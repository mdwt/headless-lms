"use strict";

const { WRITES } = require("./repository-writes.cjs");

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (child && typeof child.type === "string") walk(child, visit);
    }
  }
}

function isThisRepo(node) {
  return (
    node?.type === "MemberExpression" &&
    !node.computed &&
    node.object.type === "ThisExpression" &&
    node.property.type === "Identifier" &&
    node.property.name === "repo"
  );
}

function isFunction(node) {
  return (
    node?.type === "ArrowFunctionExpression" ||
    node?.type === "FunctionExpression" ||
    node?.type === "FunctionDeclaration"
  );
}

function paramName(param) {
  if (param?.type === "Identifier") return param.name;
  if (param?.type === "AssignmentPattern" && param.left.type === "Identifier") {
    return param.left.name;
  }
  return null;
}

function memberName(element) {
  if (element.computed || element.key?.type !== "Identifier") return null;
  return element.key.name;
}

function enclosingClassBody(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "ClassBody") return current;
  }
  return null;
}

function classFunctions(body) {
  const functions = new Map();
  if (!body) return functions;
  for (const element of body.body) {
    if (element.static) continue;
    const name = memberName(element);
    if (!name) continue;
    if (element.type === "MethodDefinition" && element.value) {
      functions.set(name, element.value);
    } else if (element.type === "PropertyDefinition" && isFunction(element.value)) {
      functions.set(name, element.value);
    }
  }
  return functions;
}

function moduleFunctions(program) {
  const functions = new Map();
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (declaration?.type === "FunctionDeclaration" && declaration.id) {
      functions.set(declaration.id.name, declaration);
    } else if (declaration?.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === "Identifier" && isFunction(declarator.init)) {
          functions.set(declarator.id.name, declarator.init);
        }
      }
    }
  }
  return functions;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a repository write goes through the unit of work, with the outbox event",
    },
    schema: [
      {
        type: "object",
        properties: { allow: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      outside:
        "write {{method}} through the unit of work: call it on the scope uow.run passes in, in that callback, so the row and its outbox event commit together. this.repo.{{method}} uses a different connection",
      passed:
        "{{callee}} writes {{method}} on the repository it is given: pass it the scope uow.run passes in, in that callback, so the row and its outbox event commit together. this.repo uses a different connection",
    },
  },
  create(context) {
    const allow = new Set(context.options[0]?.allow ?? []);
    const sourceCode = context.sourceCode ?? context.getSourceCode();
    const classes = new Map();
    let topLevel = null;

    function resolve(call) {
      const callee = call.callee;
      if (callee.type === "Identifier") {
        topLevel ??= moduleFunctions(sourceCode.ast);
        const fn = topLevel.get(callee.name);
        return fn ? { fn, label: callee.name } : null;
      }
      if (
        callee.type !== "MemberExpression" ||
        callee.computed ||
        callee.object.type !== "ThisExpression" ||
        callee.property.type !== "Identifier"
      ) {
        return null;
      }
      const body = enclosingClassBody(call);
      if (!classes.has(body)) classes.set(body, classFunctions(body));
      const fn = classes.get(body).get(callee.property.name);
      return fn ? { fn, label: `this.${callee.property.name}` } : null;
    }

    function writesThrough(fn, index, seen) {
      const visited = seen.get(fn) ?? new Set();
      if (visited.has(index)) return null;
      visited.add(index);
      seen.set(fn, visited);
      const name = paramName(fn.params[index]);
      if (!name) return null;
      const variable = sourceCode.scopeManager
        .getDeclaredVariables(fn)
        .find((declared) => declared.name === name);
      if (!variable) return null;
      const uses = new Set(variable.references.map((reference) => reference.identifier));
      let found = null;
      walk(fn.body, (node) => {
        if (found || node.type !== "CallExpression") return;
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          uses.has(callee.object) &&
          callee.property.type === "Identifier" &&
          WRITES.has(callee.property.name) &&
          !allow.has(callee.property.name)
        ) {
          found = callee.property.name;
          return;
        }
        node.arguments.forEach((argument, position) => {
          if (found || !uses.has(argument)) return;
          const target = resolve(node);
          if (target) found = writesThrough(target.fn, position, seen);
        });
      });
      return found;
    }

    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          isThisRepo(callee.object) &&
          callee.property.type === "Identifier"
        ) {
          const method = callee.property.name;
          if (WRITES.has(method) && !allow.has(method)) {
            context.report({ node, messageId: "outside", data: { method } });
          }
          return;
        }
        node.arguments.forEach((argument, position) => {
          if (!isThisRepo(argument)) return;
          const target = resolve(node);
          if (!target) return;
          const method = writesThrough(target.fn, position, new Map());
          if (!method) return;
          context.report({ node, messageId: "passed", data: { callee: target.label, method } });
        });
      },
    };
  },
};

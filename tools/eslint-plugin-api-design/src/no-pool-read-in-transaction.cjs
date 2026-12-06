"use strict";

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

function walkOwn(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (!child || typeof child.type !== "string") continue;
      if (
        child !== node &&
        (child.type === "ArrowFunctionExpression" ||
          child.type === "FunctionExpression" ||
          child.type === "FunctionDeclaration")
      ) {
        continue;
      }
      walkOwn(child, visit);
    }
  }
}

function isUowCallback(fn) {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== fn) return false;
  const callee = call.callee;
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.property?.name === "run" &&
    callee.object?.type === "MemberExpression" &&
    !callee.object.computed &&
    callee.object.object?.type === "ThisExpression" &&
    callee.object.property?.name === "uow"
  );
}

function insideUowRun(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (
      (current.type === "ArrowFunctionExpression" || current.type === "FunctionExpression") &&
      isUowCallback(current)
    ) {
      return true;
    }
  }
  return false;
}

function awaitedOrReturned(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "AwaitExpression" || current.type === "ReturnStatement") return true;
    if (
      (current.type === "ArrowFunctionExpression" || current.type === "FunctionExpression") &&
      isUowCallback(current)
    ) {
      return current.type === "ArrowFunctionExpression" && current.expression;
    }
  }
  return false;
}

function collaboratorCall(node, methodNames) {
  if (node?.type !== "CallExpression") return null;
  const callee = node.callee;
  if (callee?.type !== "MemberExpression" || callee.computed) return null;
  const object = callee.object;
  if (
    object?.type !== "MemberExpression" ||
    object.computed ||
    object.object?.type !== "ThisExpression" ||
    object.property?.type !== "Identifier"
  ) {
    return null;
  }
  const prop = object.property.name;
  if (prop === "logger" || prop === "uow" || methodNames.has(prop)) return null;
  const method = callee.property?.type === "Identifier" ? callee.property.name : "()";
  return `this.${prop}.${method}`;
}

function searchCall(node, methodNames) {
  let found = null;
  walkOwn(node, (child) => {
    if (!found) found = collaboratorCall(child, methodNames);
  });
  return found;
}

function reach(fn, methodNames) {
  if (fn.type === "ArrowFunctionExpression" && fn.expression) {
    return returnedCollaborator(fn.body, methodNames);
  }
  let found = null;
  walkOwn(fn.body, (node) => {
    if (found) return;
    if (node.type === "AwaitExpression") found = searchCall(node.argument, methodNames);
    else if (node.type === "ReturnStatement" && node.argument)
      found = returnedCollaborator(node.argument, methodNames);
  });
  return found;
}

function returnedCollaborator(node, methodNames) {
  const direct = collaboratorCall(node, methodNames);
  if (direct) return direct;
  if (node?.type === "AwaitExpression") return collaboratorCall(node.argument, methodNames);
  return null;
}

function isThisCall(node, name) {
  if (node?.type !== "CallExpression") return false;
  const callee = node.callee;
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.object?.type === "ThisExpression" &&
    callee.property?.type === "Identifier" &&
    callee.property.name === name
  );
}

function returnsOrAwaitsMethod(fn, name) {
  const returned = (node) =>
    isThisCall(node, name) || (node?.type === "AwaitExpression" && isThisCall(node.argument, name));
  if (fn.type === "ArrowFunctionExpression" && fn.expression) return returned(fn.body);
  let found = false;
  walkOwn(fn.body, (node) => {
    if (found) return;
    if (node.type === "AwaitExpression") found = containsCall(node.argument, name);
    else if (node.type === "ReturnStatement") found = returned(node.argument);
  });
  return found;
}

function containsCall(node, name) {
  let found = false;
  walkOwn(node, (child) => {
    if (found || child.type !== "CallExpression") return;
    const callee = child.callee;
    if (
      callee?.type === "MemberExpression" &&
      !callee.computed &&
      callee.object?.type === "ThisExpression" &&
      callee.property?.type === "Identifier" &&
      callee.property.name === name
    ) {
      found = true;
    }
  });
  return found;
}

function functionName(element) {
  if (element.computed || element.key?.type !== "Identifier") return null;
  return element.key.name;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a transaction does not call another service that takes a pooled connection",
    },
    schema: [],
    messages: {
      pool: "{{name}} is called inside uow.run and reaches {{via}}. Move it before the transaction: that read checks out a second pooled connection, so concurrent calls can deadlock the pool",
    },
  },
  create(context) {
    return {
      "ClassDeclaration, ClassExpression"(node) {
        const methods = new Map();
        for (const element of node.body.body) {
          if (element.static) continue;
          if (element.type === "MethodDefinition" && element.value) {
            const name = functionName(element);
            if (name) methods.set(name, element.value);
          } else if (
            element.type === "PropertyDefinition" &&
            element.value &&
            (element.value.type === "ArrowFunctionExpression" ||
              element.value.type === "FunctionExpression")
          ) {
            const name = functionName(element);
            if (name) methods.set(name, element.value);
          }
        }
        const names = new Set(methods.keys());
        const reason = new Map();
        for (const [name, fn] of methods) {
          const hit = reach(fn, names);
          if (hit) reason.set(name, hit);
        }
        let grew = true;
        while (grew) {
          grew = false;
          for (const [name, fn] of methods) {
            if (reason.has(name)) continue;
            for (const [other, via] of reason) {
              if (!returnsOrAwaitsMethod(fn, other)) continue;
              reason.set(name, `this.${other}, which reaches ${via}`);
              grew = true;
              break;
            }
          }
        }
        walk(node, (call) => {
          if (call.type !== "CallExpression" || !insideUowRun(call) || !awaitedOrReturned(call)) {
            return;
          }
          const direct = collaboratorCall(call, names);
          if (direct && awaitedOrReturned(call)) {
            context.report({ node: call, messageId: "pool", data: { name: direct, via: direct } });
            return;
          }
          const callee = call.callee;
          if (
            callee?.type !== "MemberExpression" ||
            callee.computed ||
            callee.object?.type !== "ThisExpression" ||
            callee.property?.type !== "Identifier"
          ) {
            return;
          }
          const via = reason.get(callee.property.name);
          if (!via) return;
          context.report({
            node: call,
            messageId: "pool",
            data: { name: `this.${callee.property.name}`, via },
          });
        });
      },
    };
  },
};

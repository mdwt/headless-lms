"use strict";

function walk(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) {
        if (child && typeof child.type === "string") walk(child, visit);
      }
    } else if (value && typeof value.type === "string") {
      walk(value, visit);
    }
  }
}

function insideRun(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (
      (current.type === "ArrowFunctionExpression" || current.type === "FunctionExpression") &&
      current.parent?.type === "CallExpression" &&
      current.parent.arguments[0] === current &&
      current.parent.callee?.type === "MemberExpression" &&
      !current.parent.callee.computed &&
      current.parent.callee.property?.name === "run"
    ) {
      return true;
    }
  }
  return false;
}

function collaboratorAwait(fn, methodNames) {
  let found = null;
  walk(fn.body, (node) => {
    if (found || node.type !== "AwaitExpression" || node.argument?.type !== "CallExpression")
      return;
    const callee = node.argument.callee;
    if (callee?.type !== "MemberExpression" || callee.computed) return;
    const object = callee.object;
    if (
      object?.type !== "MemberExpression" ||
      object.computed ||
      object.object?.type !== "ThisExpression" ||
      object.property?.type !== "Identifier"
    ) {
      return;
    }
    const prop = object.property.name;
    if (prop === "logger" || prop === "uow" || methodNames.has(prop)) return;
    const method = callee.property?.type === "Identifier" ? callee.property.name : "()";
    found = `this.${prop}.${method}`;
  });
  return found;
}

function callsMethod(fn, name) {
  let found = false;
  walk(fn.body, (node) => {
    if (found || node.type !== "CallExpression") return;
    const callee = node.callee;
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
          if (
            element.type === "MethodDefinition" &&
            !element.static &&
            element.key.type === "Identifier" &&
            element.value
          ) {
            methods.set(element.key.name, element.value);
          }
        }
        const names = new Set(methods.keys());
        const reason = new Map();
        for (const [name, fn] of methods) {
          const hit = collaboratorAwait(fn, names);
          if (hit) reason.set(name, hit);
        }
        let grew = true;
        while (grew) {
          grew = false;
          for (const [name, fn] of methods) {
            if (reason.has(name)) continue;
            for (const [other, via] of reason) {
              if (!callsMethod(fn, other)) continue;
              reason.set(name, `this.${other}, which reaches ${via}`);
              grew = true;
              break;
            }
          }
        }
        walk(node, (call) => {
          if (call.type !== "CallExpression" || !insideRun(call)) return;
          const callee = call.callee;
          if (
            callee?.type !== "MemberExpression" ||
            callee.computed ||
            callee.object?.type !== "ThisExpression" ||
            callee.property?.type !== "Identifier"
          ) {
            return;
          }
          const name = callee.property.name;
          const via = reason.get(name);
          if (!via) return;
          context.report({ node: call, messageId: "pool", data: { name: `this.${name}`, via } });
        });
      },
    };
  },
};

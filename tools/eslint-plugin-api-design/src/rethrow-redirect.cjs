"use strict";

function walk(node, visit) {
  if (!node || typeof node.type !== "string") {
    return;
  }
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") {
      continue;
    }
    const value = node[key];
    if (Array.isArray(value)) {
      value.forEach((child) => walk(child, visit));
    } else if (value && typeof value.type === "string") {
      walk(value, visit);
    }
  }
}

function isToastError(node) {
  const callee = node.callee;
  return (
    node.type === "CallExpression" &&
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "error" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "toast"
  );
}

function isRethrow(node, binding) {
  return (
    node.type === "CallExpression" &&
    calleeName(node.callee) === "unstable_rethrow" &&
    binding !== null &&
    node.arguments.length === 1 &&
    node.arguments[0].type === "Identifier" &&
    node.arguments[0].name === binding
  );
}

function calleeName(callee) {
  return callee.type === "Identifier" ? callee.name : null;
}

function bindingOf(clause) {
  const param = clause.param;
  return param && param.type === "Identifier" ? param.name : null;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a catch that shows toast.error rethrows Next's redirect first",
    },
    schema: [],
    messages: {
      swallowed:
        'Call `unstable_rethrow({{binding}})` before `toast.error`. An expired admin session rejects the server action with a redirect, and catching it here shows "We couldn\'t reach the server" instead of sending the person to sign-in. Import `unstable_rethrow` from `next/navigation`.',
    },
  },
  create(context) {
    return {
      CatchClause(clause) {
        const binding = bindingOf(clause);
        const toasts = [];
        let rethrowAt = Infinity;
        walk(clause.body, (node) => {
          if (isToastError(node)) {
            toasts.push(node);
          } else if (isRethrow(node, binding)) {
            rethrowAt = Math.min(rethrowAt, node.range[0]);
          }
        });
        const firstToast = toasts[0];
        if (firstToast && rethrowAt > firstToast.range[0]) {
          context.report({
            node: clause,
            messageId: "swallowed",
            data: { binding: binding ?? "error" },
          });
        }
      },
    };
  },
};

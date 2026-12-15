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

function isStateSetter(node) {
  return (
    node.type === "CallExpression" &&
    node.callee.type === "Identifier" &&
    /^set[A-Z]/.test(node.callee.name)
  );
}

function isNewThrow(node) {
  return node.type === "ThrowStatement" && node.argument?.type === "NewExpression";
}

function handlesError(node) {
  return isToastError(node) || isStateSetter(node) || isNewThrow(node);
}

function promiseCatchCallback(node) {
  const callee = node.callee;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier" ||
    callee.property.name !== "catch"
  ) {
    return null;
  }
  const callback = node.arguments[0];
  if (callback?.type !== "ArrowFunctionExpression" && callback?.type !== "FunctionExpression") {
    return null;
  }
  return callback;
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
      description: "a catch that shows an error rethrows Next's redirect first",
    },
    schema: [],
    messages: {
      swallowedPromise:
        "Call `unstable_rethrow({{binding}})` first in this `.catch`. An expired admin session rejects the server action with a redirect, and handling it here shows an error instead of sending the person to sign-in. Import `unstable_rethrow` from `next/navigation`.",
      swallowed:
        'Call `unstable_rethrow({{binding}})` before `toast.error`. An expired admin session rejects the server action with a redirect, and catching it here shows "We couldn\'t reach the server" instead of sending the person to sign-in. Import `unstable_rethrow` from `next/navigation`.',
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        const callback = promiseCatchCallback(node);
        if (!callback) return;
        const param = callback.params[0];
        const binding = param?.type === "Identifier" ? param.name : null;
        let handledAt = Infinity;
        let rethrowAt = Infinity;
        walk(callback.body, (child) => {
          if (handlesError(child)) {
            handledAt = Math.min(handledAt, child.range[0]);
          } else if (isRethrow(child, binding)) {
            rethrowAt = Math.min(rethrowAt, child.range[0]);
          }
        });
        if (handledAt !== Infinity && rethrowAt > handledAt) {
          context.report({
            node: callback,
            messageId: "swallowedPromise",
            data: { binding: binding ?? "error" },
          });
        }
      },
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

"use strict";

const LEVELS = new Set(["debug", "info", "warn", "error"]);
const CAUGHT = new Set(["error", "err", "e"]);

function isLoggerCall(node) {
  const callee = node.callee;
  if (!callee || callee.type !== "MemberExpression" || callee.computed) {
    return false;
  }
  if (callee.property.type !== "Identifier" || !LEVELS.has(callee.property.name)) {
    return false;
  }
  const object = callee.object;
  if (object.type === "Identifier") {
    return object.name === "logger" || object.name === "log";
  }
  return (
    object.type === "MemberExpression" &&
    !object.computed &&
    object.property.type === "Identifier" &&
    (object.property.name === "logger" || object.property.name === "log")
  );
}

function isErrorKey(property) {
  if (property.type !== "Property" || property.computed) {
    return false;
  }
  if (property.key.type === "Identifier") {
    return property.key.name === "error";
  }
  return property.key.type === "Literal" && property.key.value === "error";
}

function isErrorType(type) {
  return (
    type.type === "TSTypeReference" &&
    type.typeName.type === "Identifier" &&
    type.typeName.name === "Error"
  );
}

function unwrap(node) {
  return node?.type === "ChainExpression" ? node.expression : node;
}

function messageOf(node) {
  const expr = unwrap(node);
  return (
    expr?.type === "MemberExpression" &&
    !expr.computed &&
    expr.property.type === "Identifier" &&
    expr.property.name === "message"
  );
}

function dropsCause(node) {
  const expr = unwrap(node);
  if (messageOf(expr)) {
    const object = unwrap(expr.object);
    if (object.type === "TSAsExpression") {
      return isErrorType(object.typeAnnotation);
    }
    return object.type === "Identifier" && CAUGHT.has(object.name);
  }
  if (
    expr.type === "CallExpression" &&
    expr.callee.type === "Identifier" &&
    expr.callee.name === "String"
  ) {
    const arg = expr.arguments[0];
    if (!arg) return false;
    if (arg.type === "Identifier") return CAUGHT.has(arg.name);
    return dropsCause(arg);
  }
  return (
    node.type === "ConditionalExpression" &&
    node.test.type === "BinaryExpression" &&
    node.test.operator === "instanceof" &&
    node.test.right.type === "Identifier" &&
    node.test.right.name === "Error" &&
    messageOf(node.consequent)
  );
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a logged error is describeError(err), so an AggregateError keeps its cause",
    },
    schema: [],
    messages: {
      cause:
        "Log `describeError(err)` from `@headless-lms/core/shared/logger` in this `error` field. `(err as Error).message`, `err.message`, `err?.message` and `String(err)` drop the cause: a refused connection is an AggregateError whose own message is empty, so the log line never says why it failed.",
    },
  },
  create(context) {
    return {
      CallExpression(node) {
        if (!isLoggerCall(node)) {
          return;
        }
        for (const argument of node.arguments) {
          if (argument.type !== "ObjectExpression") {
            continue;
          }
          for (const property of argument.properties) {
            if (isErrorKey(property) && dropsCause(property.value)) {
              context.report({ node: property.value, messageId: "cause" });
            }
          }
        }
      },
    };
  },
};

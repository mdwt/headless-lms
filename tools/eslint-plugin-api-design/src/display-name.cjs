"use strict";

const STRING_TRANSFORMS = new Set(["trim", "trimStart", "trimEnd", "toUpperCase", "toLowerCase"]);

function unwrap(node) {
  let current = node;
  while (
    current &&
    (current.type === "ChainExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSAsExpression")
  ) {
    current = current.expression;
  }
  return current;
}

function nameOf(node) {
  const current = unwrap(node);
  if (!current) return null;
  if (
    current.type === "Identifier" &&
    (current.name === "firstName" || current.name === "lastName")
  ) {
    return current.name;
  }
  if (
    current.type === "MemberExpression" &&
    !current.computed &&
    current.property.type === "Identifier" &&
    (current.property.name === "firstName" || current.property.name === "lastName")
  ) {
    return current.property.name;
  }
  return null;
}

function partName(node) {
  const current = unwrap(node);
  if (!current) return null;
  if (
    current.type === "LogicalExpression" &&
    (current.operator === "??" || current.operator === "||")
  ) {
    return partName(current.left);
  }
  if (
    current.type === "CallExpression" &&
    current.arguments.length === 0 &&
    current.callee.type === "MemberExpression" &&
    !current.callee.computed &&
    current.callee.property.type === "Identifier" &&
    STRING_TRANSFORMS.has(current.callee.property.name)
  ) {
    return partName(current.callee.object);
  }
  return nameOf(current);
}

function isSqlTag(tag) {
  const current = unwrap(tag);
  if (current.type === "Identifier") return current.name === "sql";
  if (current.type === "MemberExpression") {
    return current.object.type === "Identifier" && current.object.name === "sql";
  }
  return false;
}

function isStringTemplate(node) {
  if (node.type !== "TemplateLiteral") return false;
  const parent = node.parent;
  return !(
    parent?.type === "TaggedTemplateExpression" &&
    parent.quasi === node &&
    isSqlTag(parent.tag)
  );
}

function isJoinNode(node) {
  const current = unwrap(node);
  if (!current) return false;
  if (current.type === "BinaryExpression" && current.operator === "+") return true;
  return isStringTemplate(current);
}

function operands(node, into) {
  const current = unwrap(node);
  if (!current) return;
  if (current.type === "BinaryExpression" && current.operator === "+") {
    operands(current.left, into);
    operands(current.right, into);
    return;
  }
  if (isStringTemplate(current)) {
    for (const expression of current.expressions) operands(expression, into);
    return;
  }
  into.push(current);
}

function joinsBoth(node) {
  const parts = [];
  operands(node, parts);
  const names = new Set(parts.map(partName).filter(Boolean));
  return names.has("firstName") && names.has("lastName");
}

function isOutermost(node) {
  let parent = node.parent;
  while (
    parent &&
    (parent.type === "ChainExpression" ||
      parent.type === "TSNonNullExpression" ||
      parent.type === "TSAsExpression")
  ) {
    parent = parent.parent;
  }
  return !parent || !isJoinNode(parent);
}

function isSpaceSeparator(args) {
  if (args.length === 0) return true;
  if (args.length !== 1) return false;
  const [separator] = args;
  if (separator.type === "Literal" && typeof separator.value === "string") {
    return /^\s*$/.test(separator.value);
  }
  if (separator.type === "TemplateLiteral" && separator.expressions.length === 0) {
    return /^\s*$/.test(separator.quasis[0].value.cooked ?? "");
  }
  return false;
}

function isNamePair(array) {
  if (array.type !== "ArrayExpression" || array.elements.length !== 2) return false;
  const names = new Set(array.elements.map((element) => (element ? partName(element) : null)));
  return names.has("firstName") && names.has("lastName");
}

const MESSAGE =
  'use displayName() from @headless-lms/core/shared/person-name; joining firstName and lastName by hand prints the word "null" when a name is missing';

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a person's display name goes through displayName()",
    },
    schema: [],
    messages: { handRolled: MESSAGE },
  },
  create(context) {
    function check(node) {
      if (!isOutermost(node)) return;
      if (joinsBoth(node)) context.report({ node, messageId: "handRolled" });
    }
    return {
      TemplateLiteral(node) {
        if (!isStringTemplate(node)) return;
        check(node);
      },
      BinaryExpression(node) {
        if (node.operator !== "+") return;
        check(node);
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== "MemberExpression" ||
          callee.computed ||
          callee.property.type !== "Identifier" ||
          callee.property.name !== "join"
        ) {
          return;
        }
        if (!isSpaceSeparator(node.arguments)) return;
        let parts = unwrap(callee.object);
        while (
          parts.type === "CallExpression" &&
          parts.callee.type === "MemberExpression" &&
          !parts.callee.computed &&
          parts.callee.property.type === "Identifier" &&
          (parts.callee.property.name === "filter" || parts.callee.property.name === "map")
        ) {
          parts = unwrap(parts.callee.object);
        }
        if (!isNamePair(parts)) return;
        context.report({ node, messageId: "handRolled" });
      },
    };
  },
};

"use strict";

function nameOf(node) {
  if (!node) return null;
  if (node.type === "Identifier" && (node.name === "firstName" || node.name === "lastName")) {
    return node.name;
  }
  if (node.type === "ChainExpression") return nameOf(node.expression);
  if (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    (node.property.name === "firstName" || node.property.name === "lastName")
  ) {
    return node.property.name;
  }
  return null;
}

function collect(node, into) {
  if (!node || typeof node !== "object") return;
  const hit = nameOf(node);
  if (hit) {
    into.add(hit);
    return;
  }
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    if (Array.isArray(value)) {
      for (const child of value) collect(child, into);
    } else if (value && typeof value.type === "string") {
      collect(value, into);
    }
  }
}

function hasBoth(node) {
  const names = new Set();
  collect(node, names);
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
    return {
      TemplateLiteral(node) {
        if (node.expressions.length > 0 && hasBoth(node)) {
          context.report({ node, messageId: "handRolled" });
        }
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type !== "MemberExpression" ||
          callee.computed ||
          callee.property.name !== "join"
        ) {
          return;
        }
        const filter = callee.object;
        if (filter.type !== "CallExpression") return;
        const filterCallee = filter.callee;
        if (
          filterCallee.type !== "MemberExpression" ||
          filterCallee.computed ||
          filterCallee.property.name !== "filter"
        ) {
          return;
        }
        if (!hasBoth(filterCallee.object)) return;
        context.report({ node, messageId: "handRolled" });
      },
    };
  },
};

"use strict";

const { WRITES } = require("./repository-writes.cjs");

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
    },
  },
  create(context) {
    const allow = new Set(context.options[0]?.allow ?? []);
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        const object = callee.object;
        if (
          object.type !== "MemberExpression" ||
          object.computed ||
          object.object.type !== "ThisExpression" ||
          object.property.type !== "Identifier" ||
          object.property.name !== "repo" ||
          callee.property.type !== "Identifier"
        ) {
          return;
        }
        const method = callee.property.name;
        if (!WRITES.has(method) || allow.has(method)) return;
        context.report({ node, messageId: "outside", data: { method } });
      },
    };
  },
};

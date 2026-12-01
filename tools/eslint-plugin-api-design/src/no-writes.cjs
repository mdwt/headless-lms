"use strict";

const { sqlTexts } = require("./sql.cjs");

const WRITE_METHODS = new Set(["insert", "update", "delete"]);
const DATABASE_RECEIVERS = ["db", "tx", "database", "transaction"];
const WRITE_SQL =
  /\b(insert\s+into|delete\s+from|update\s+(?:only\s+)?"?[a-z_][a-z0-9_]*"?\s+(?:as\s+)?(?:[a-z_][a-z0-9_]*\s+)?set|truncate\s|merge\s+into|drop\s+(?:table|view)|alter\s+table)\b/i;

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a query never runs INSERT, UPDATE or DELETE (docs/api-design.md, rule 4)",
    },
    schema: [
      {
        type: "object",
        properties: { receivers: { type: "array", items: { type: "string" } } },
        additionalProperties: false,
      },
    ],
    messages: {
      method:
        "`.{{method}}()` in query code. A query never writes; a write is a command in the context that owns the table (docs/api-design.md, rule 4).",
      sql: "SQL in query code writes (`{{statement}}`). A query never writes; a write is a command in the context that owns the table (docs/api-design.md, rule 4).",
    },
  },
  create(context) {
    const receivers = new Set(context.options[0]?.receivers ?? DATABASE_RECEIVERS);
    return {
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          !callee.computed &&
          callee.property.type === "Identifier" &&
          WRITE_METHODS.has(callee.property.name) &&
          isDatabase(callee.object)
        ) {
          context.report({
            node: callee.property,
            messageId: "method",
            data: { method: callee.property.name },
          });
        }
        reportSql(node);
      },
      TaggedTemplateExpression: reportSql,
    };

    function isDatabase(node) {
      let current = node;
      while (current.type === "CallExpression" || current.type === "MemberExpression") {
        if (
          current.type === "MemberExpression" &&
          current.object.type === "ThisExpression" &&
          !current.computed &&
          current.property.type === "Identifier"
        ) {
          return receivers.has(current.property.name);
        }
        current = current.type === "CallExpression" ? current.callee : current.object;
      }
      return current.type === "Identifier" && receivers.has(current.name);
    }

    function reportSql(node) {
      for (const { node: at, text } of sqlTexts(node)) {
        const match = WRITE_SQL.exec(text);
        if (match) {
          context.report({
            node: at,
            messageId: "sql",
            data: { statement: match[1].replace(/\s+/g, " ").trim() },
          });
        }
      }
    }
  },
};

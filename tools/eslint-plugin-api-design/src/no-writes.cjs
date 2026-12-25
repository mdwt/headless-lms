"use strict";

const { PLACEHOLDER, sqlStatement } = require("./sql.cjs");

const WRITE_METHODS = new Set(["insert", "update", "delete"]);
const DATABASE_RECEIVERS = ["db", "tx", "database", "transaction"];
const TABLE = `(?:${PLACEHOLDER}|"?[a-z_][a-z0-9_]*"?)`;
const WRITE_SQL = new RegExp(
  [
    "insert\\s+into\\b",
    "delete\\s+from\\b",
    `update\\s+(?:only\\s+)?${TABLE}\\s+(?:as\\s+)?(?:[a-z_][a-z0-9_]*\\s+)?set\\b`,
    "truncate\\s",
    "merge\\s+into\\b",
    "drop\\s+(?:table|view)\\b",
    "alter\\s+table\\b",
    "for\\s+(?:no\\s+key\\s+)?update\\b",
    "for\\s+(?:key\\s+)?share\\b",
    "(?:nextval|setval|set_config|pg_notify|pg_advisory_lock|pg_advisory_xact_lock)\\s*\\(",
  ]
    .map((pattern) => `\\b${pattern}`)
    .join("|"),
  "i",
);

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "a query never runs INSERT, UPDATE or DELETE, locks rows or calls a function that writes (docs/api-design.md, rule 4)",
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
      const statement = sqlStatement(node);
      const match = statement && WRITE_SQL.exec(statement.text);
      if (match) {
        context.report({
          node: statement.node,
          messageId: "sql",
          data: {
            statement: match[0].replace(/\s+/g, " ").replaceAll(PLACEHOLDER, "${…}").trim(),
          },
        });
      }
    }
  },
};

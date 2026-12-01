"use strict";

const { sqlTexts } = require("./sql.cjs");

const TABLE_REFERENCE = /\b(?:from|join|into|update|table)\s+(?:only\s+)?"?([a-z_][a-z0-9_]*)"?/gi;

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "SQL text names only tables of the schema modules this file may use (docs/api-design.md, rules 1 and 4)",
    },
    schema: [
      {
        type: "object",
        properties: {
          tables: { type: "object", additionalProperties: { type: "string" } },
          allow: { type: "array", items: { type: "string" } },
          reason: { type: "string" },
        },
        required: ["tables", "allow"],
        additionalProperties: false,
      },
    ],
    messages: {
      foreign: "SQL names `{{table}}`, a table of schema/{{module}}. {{reason}}",
    },
  },
  create(context) {
    const { tables, allow, reason = "" } = context.options[0];
    const allowed = new Set(allow);
    const check = (node) => {
      for (const { node: at, text } of sqlTexts(node)) {
        for (const match of text.matchAll(TABLE_REFERENCE)) {
          const table = match[1].toLowerCase();
          const module = tables[table];
          if (module && !allowed.has(module)) {
            context.report({ node: at, messageId: "foreign", data: { table, module, reason } });
          }
        }
      }
    };
    return { TaggedTemplateExpression: check, CallExpression: check };
  },
};

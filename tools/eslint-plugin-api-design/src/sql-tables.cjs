"use strict";

const { sqlTexts } = require("./sql.cjs");

const NAME = String.raw`"?([a-z_][a-z0-9_]*)"?`;
const QUALIFIED = String.raw`(?:"?[a-z_][a-z0-9_]*"?\s*\.\s*)?${NAME}`;
const TABLE_REFERENCE = new RegExp(
  String.raw`\b(from|join|into|update|table)\s+(?:only\s+)?${QUALIFIED}`,
  "gi",
);
const LISTED_TABLE = new RegExp(
  String.raw`^(?:\s+(?:as\s+)?(?!(?:where|join|left|right|inner|outer|full|cross|on|group|order|limit|union|lateral)\b)[a-z_][a-z0-9_]*)?\s*,\s*(?:only\s+)?${QUALIFIED}`,
  "i",
);

function tablesIn(text) {
  const tables = [];
  for (const match of text.matchAll(TABLE_REFERENCE)) {
    tables.push(match[2]);
    if (match[1].toLowerCase() !== "from") {
      continue;
    }
    let rest = text.slice(match.index + match[0].length);
    let listed = LISTED_TABLE.exec(rest);
    while (listed) {
      tables.push(listed[1]);
      rest = rest.slice(listed[0].length);
      listed = LISTED_TABLE.exec(rest);
    }
  }
  return tables;
}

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
        for (const name of tablesIn(text)) {
          const table = name.toLowerCase();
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

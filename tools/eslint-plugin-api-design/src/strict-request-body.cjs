"use strict";

const fs = require("node:fs");
const path = require("node:path");

let scanned = null;

function bodyNamesFromRoutes(cwd) {
  if (scanned) {
    return scanned;
  }
  const dir = path.join(cwd, "packages/server/src/http/routes");
  const names = new Set();
  if (!fs.existsSync(dir)) {
    scanned = names;
    return names;
  }
  for (const file of fs.readdirSync(dir, { recursive: true })) {
    if (!file.endsWith(".ts") || file.endsWith(".test.ts")) {
      continue;
    }
    const text = fs.readFileSync(path.join(dir, file), "utf8");
    for (const match of text.matchAll(/body:\s*([A-Z][A-Za-z0-9]*)/g)) {
      names.add(match[1]);
    }
  }
  scanned = names;
  return names;
}

function isStrictSchema(node, bindings, seen) {
  if (!node) {
    return false;
  }
  if (node.type === "Identifier") {
    if (seen.has(node.name)) {
      return false;
    }
    const init = bindings.get(node.name);
    if (!init) {
      return false;
    }
    seen.add(node.name);
    return isStrictSchema(init, bindings, seen);
  }
  if (node.type !== "CallExpression") {
    return false;
  }
  const callee = node.callee;
  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  ) {
    return false;
  }
  const name = callee.property.name;
  if (name === "strict" || name === "strictObject") {
    return true;
  }
  if (name === "discriminatedUnion") {
    const options = node.arguments[1];
    if (!options || options.type !== "ArrayExpression") {
      return false;
    }
    return options.elements.every((element) =>
      element ? isStrictSchema(element, bindings, seen) : false,
    );
  }
  if (name === "describe" || name === "refine" || name === "superRefine" || name === "check") {
    return isStrictSchema(callee.object, bindings, seen);
  }
  return false;
}

function bindingsIn(program) {
  const bindings = new Map();
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (!declaration || declaration.type !== "VariableDeclaration") {
      continue;
    }
    for (const declarator of declaration.declarations) {
      if (declarator.id.type === "Identifier" && declarator.init) {
        bindings.set(declarator.id.name, declarator.init);
      }
    }
  }
  return bindings;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a request-body schema rejects unknown fields with z.strictObject or .strict()",
    },
    schema: [
      {
        type: "object",
        properties: {
          bodies: { type: "array", items: { type: "string" }, uniqueItems: true },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      loose:
        "Request body {{name}} must be z.strictObject(...) or end in .strict(). An unknown field is then a 400. Response schemas are left alone.",
    },
  },
  create(context) {
    const option = context.options[0] ?? {};
    const bodies = option.bodies
      ? new Set(option.bodies)
      : bodyNamesFromRoutes(context.cwd ?? process.cwd());
    return {
      Program(program) {
        const bindings = bindingsIn(program);
        for (const statement of program.body) {
          if (statement.type !== "ExportNamedDeclaration" || !statement.declaration) {
            continue;
          }
          const declaration = statement.declaration;
          if (declaration.type !== "VariableDeclaration") {
            continue;
          }
          for (const declarator of declaration.declarations) {
            if (declarator.id.type !== "Identifier" || !bodies.has(declarator.id.name)) {
              continue;
            }
            if (!isStrictSchema(declarator.init, bindings, new Set())) {
              context.report({
                node: declarator.id,
                messageId: "loose",
                data: { name: declarator.id.name },
              });
            }
          }
        }
      },
    };
  },
};

"use strict";

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "a page of data for a caller comes from a query, never from a repository (docs/api-design.md, rule 3)",
    },
    schema: [
      {
        type: "object",
        properties: {
          interfaces: { type: "string" },
          pageTypes: { type: "string" },
          known: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      paged:
        "`{{name}}` returns a page from a repository. A list or a page of data for a caller is a query on the context's query port, with its joins, filters, sorting and paging in one SQL statement (docs/api-design.md, rule 3).",
      stale:
        "`{{name}}` is listed as a known paged repository method but no longer is one. Remove it from the list in .eslintrc.cjs.",
    },
  },
  create(context) {
    const options = context.options[0] ?? {};
    const interfaces = new RegExp(options.interfaces ?? "Repository$");
    const pageTypes = new RegExp(options.pageTypes ?? "^(Page|[A-Z][A-Za-z]*Page)$");
    const known = new Set(options.known ?? []);
    const seen = new Set();

    return {
      TSInterfaceDeclaration(node) {
        if (!interfaces.test(node.id.name)) {
          return;
        }
        for (const member of node.body.body) {
          const returns = returnTypeOf(member);
          if (!returns || !mentionsPage(returns)) {
            continue;
          }
          const name = `${node.id.name}.${keyOf(member)}`;
          seen.add(name);
          if (!known.has(name)) {
            context.report({ node: member, messageId: "paged", data: { name } });
          }
        }
      },
      "Program:exit"(node) {
        for (const name of known) {
          const [owner] = name.split(".");
          if (declares(node, owner) && !seen.has(name)) {
            context.report({ node, messageId: "stale", data: { name } });
          }
        }
      },
    };

    function declares(program, owner) {
      return program.body.some((statement) => {
        const declaration =
          statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
        return declaration?.type === "TSInterfaceDeclaration" && declaration.id.name === owner;
      });
    }

    function keyOf(member) {
      return member.key && member.key.type === "Identifier" ? member.key.name : "?";
    }

    function returnTypeOf(member) {
      if (member.type === "TSMethodSignature") {
        return member.returnType?.typeAnnotation ?? null;
      }
      if (member.type === "TSPropertySignature") {
        const annotation = member.typeAnnotation?.typeAnnotation;
        return annotation?.type === "TSFunctionType"
          ? (annotation.returnType?.typeAnnotation ?? null)
          : null;
      }
      return null;
    }

    function mentionsPage(type) {
      if (!type || typeof type !== "object") {
        return false;
      }
      if (
        type.type === "TSTypeReference" &&
        type.typeName.type === "Identifier" &&
        pageTypes.test(type.typeName.name)
      ) {
        return true;
      }
      for (const key of Object.keys(type)) {
        if (key === "parent" || key === "loc" || key === "range") {
          continue;
        }
        const value = type[key];
        if (Array.isArray(value)) {
          if (value.some(mentionsPage)) {
            return true;
          }
        } else if (value && typeof value === "object" && typeof value.type === "string") {
          if (mentionsPage(value)) {
            return true;
          }
        }
      }
      return false;
    }
  },
};

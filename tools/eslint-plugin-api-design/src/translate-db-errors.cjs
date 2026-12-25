"use strict";

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description:
        "every repository and query class is passed to translateDbErrors in the same file",
    },
    schema: [],
    messages: {
      missing:
        "Call `translateDbErrors({{name}})` in this file, next to the class. Without it a failed query throws the driver's error, and that message contains every bind parameter (search text, emails, ids) and the SQL. `translateDbErrors` in `adapters/db/src/sql/pg-errors.ts` turns it into a `DbQueryError` that keeps the SQL and the Postgres fields and drops the parameters.",
    },
  },
  create(context) {
    const classes = [];
    const wrapped = new Set();
    return {
      ClassDeclaration(node) {
        if (node.id) {
          classes.push(node);
        }
      },
      CallExpression(node) {
        const [argument] = node.arguments;
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "translateDbErrors" &&
          argument &&
          argument.type === "Identifier"
        ) {
          wrapped.add(argument.name);
        }
      },
      "Program:exit"() {
        for (const declaration of classes) {
          if (!wrapped.has(declaration.id.name)) {
            context.report({
              node: declaration.id,
              messageId: "missing",
              data: { name: declaration.id.name },
            });
          }
        }
      },
    };
  },
};

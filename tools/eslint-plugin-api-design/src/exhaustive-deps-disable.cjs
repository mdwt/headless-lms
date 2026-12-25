"use strict";

const DIRECTIVE = /^\s*eslint-disable(?:-next-line|-line)?\s+([\s\S]*)$/;
const DESCRIPTION = /\s-{2,}\s/;
const RULE = "react-hooks/exhaustive-deps";

function unexplained(value) {
  const match = DIRECTIVE.exec(value);
  if (!match) return false;
  const rest = match[1];
  const split = DESCRIPTION.exec(rest);
  const rules = split ? rest.slice(0, split.index) : rest;
  if (!rules.split(/[\s,]+/).includes(RULE)) return false;
  const reason = split ? rest.slice(split.index + split[0].length) : "";
  return reason.trim() === "";
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "react-hooks/exhaustive-deps is not disabled without a reason",
    },
    schema: [
      {
        type: "object",
        properties: { resetHelpers: { type: "boolean" } },
        additionalProperties: false,
      },
    ],
    messages: {
      suppressed:
        "fix the dependency list instead of disabling react-hooks/exhaustive-deps. A suppression needs a reason after --",
      resetHelpers:
        "call useResetOnOpen or useResetWhen from @/lib/use-reset-form instead of disabling react-hooks/exhaustive-deps. A suppression needs a reason after --",
    },
  },
  create(context) {
    const source = context.sourceCode ?? context.getSourceCode();
    const messageId = context.options[0]?.resetHelpers ? "resetHelpers" : "suppressed";
    return {
      Program() {
        for (const comment of source.getAllComments()) {
          if (!unexplained(comment.value)) continue;
          context.report({ loc: comment.loc, messageId });
        }
      },
    };
  },
};

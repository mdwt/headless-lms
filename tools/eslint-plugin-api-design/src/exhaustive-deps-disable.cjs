"use strict";

const DISABLE = /eslint-disable(?:-next-line|-line)?(?:\s+\S+)*\s+react-hooks\/exhaustive-deps\b/;
const REASON = /react-hooks\/exhaustive-deps\s+--\s+\S/;

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "react-hooks/exhaustive-deps is not disabled without a reason",
    },
    schema: [],
    messages: {
      suppressed:
        "call useResetOnOpen or useResetWhen from @/lib/use-reset-form instead of disabling react-hooks/exhaustive-deps. A suppression needs a reason after --",
    },
  },
  create(context) {
    const source = context.sourceCode ?? context.getSourceCode();
    return {
      Program() {
        for (const comment of source.getAllComments()) {
          if (!DISABLE.test(comment.value) || REASON.test(comment.value)) continue;
          context.report({ loc: comment.loc, messageId: "suppressed" });
        }
      },
    };
  },
};

"use strict";

function isSqlTag(tag) {
  if (!tag) {
    return false;
  }
  if (tag.type === "Identifier") {
    return tag.name === "sql";
  }
  if (tag.type === "MemberExpression") {
    return tag.object.type === "Identifier" && tag.object.name === "sql";
  }
  return false;
}

function isSqlRawCall(node) {
  const callee = node.callee;
  return (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier" &&
    callee.object.name === "sql" &&
    callee.property.type === "Identifier" &&
    callee.property.name === "raw"
  );
}

function sqlTexts(node) {
  if (node.type === "TaggedTemplateExpression" && isSqlTag(node.tag)) {
    return node.quasi.quasis.map((quasi) => ({ node: quasi, text: quasi.value.cooked ?? "" }));
  }
  if (node.type === "CallExpression" && isSqlRawCall(node)) {
    return node.arguments.flatMap((argument) => {
      if (argument.type === "Literal" && typeof argument.value === "string") {
        return [{ node: argument, text: argument.value }];
      }
      if (argument.type === "TemplateLiteral") {
        return argument.quasis.map((quasi) => ({ node: quasi, text: quasi.value.cooked ?? "" }));
      }
      return [];
    });
  }
  return [];
}

module.exports = { sqlTexts };

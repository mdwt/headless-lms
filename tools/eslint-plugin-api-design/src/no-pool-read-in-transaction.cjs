"use strict";

function isClass(node) {
  return node?.type === "ClassDeclaration" || node?.type === "ClassExpression";
}

function isFunction(node) {
  return (
    node?.type === "ArrowFunctionExpression" ||
    node?.type === "FunctionExpression" ||
    node?.type === "FunctionDeclaration"
  );
}

function walkClass(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (!child || typeof child.type !== "string" || isClass(child)) continue;
      walkClass(child, visit);
    }
  }
}

function walkOwn(node, visit) {
  if (!node || typeof node !== "object") return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === "parent") continue;
    const value = node[key];
    const children = Array.isArray(value) ? value : [value];
    for (const child of children) {
      if (!child || typeof child.type !== "string") continue;
      if (child !== node && (isFunction(child) || isClass(child))) continue;
      walkOwn(child, visit);
    }
  }
}

function isUowCallback(fn) {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || call.arguments[0] !== fn) return false;
  const callee = call.callee;
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.property?.name === "run" &&
    callee.object?.type === "MemberExpression" &&
    !callee.object.computed &&
    callee.object.object?.type === "ThisExpression" &&
    callee.object.property?.name === "uow"
  );
}

function insideUowRun(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (
      (current.type === "ArrowFunctionExpression" || current.type === "FunctionExpression") &&
      isUowCallback(current)
    ) {
      return true;
    }
  }
  return false;
}

function awaitedOrReturned(node) {
  for (let current = node.parent; current; current = current.parent) {
    if (current.type === "AwaitExpression" || current.type === "ReturnStatement") return true;
    if (
      (current.type === "ArrowFunctionExpression" || current.type === "FunctionExpression") &&
      isUowCallback(current)
    ) {
      return current.type === "ArrowFunctionExpression" && current.expression;
    }
  }
  return false;
}

const BUILT_IN_TYPES = [Array, Date, Map, Set, String, Promise];

const BUILT_INS = new Set(
  BUILT_IN_TYPES.flatMap((type) => Object.getOwnPropertyNames(type.prototype)).filter(
    (name) => name !== "constructor",
  ),
);

const BUILT_IN_NAMES = new Set([
  "Array",
  "Date",
  "Map",
  "ReadonlyArray",
  "ReadonlyMap",
  "ReadonlySet",
  "Set",
  "WeakMap",
  "WeakSet",
]);

function isBuiltInType(annotation) {
  const type = annotation?.type === "TSTypeAnnotation" ? annotation.typeAnnotation : annotation;
  if (!type) return false;
  if (type.type === "TSArrayType" || type.type === "TSStringKeyword") return true;
  if (type.type === "TSTypeOperator") return isBuiltInType(type.typeAnnotation);
  return (
    type.type === "TSTypeReference" &&
    type.typeName?.type === "Identifier" &&
    BUILT_IN_NAMES.has(type.typeName.name)
  );
}

function isBuiltInValue(value) {
  if (!value) return false;
  if (value.type === "ArrayExpression") return true;
  if (value.type === "Literal" && typeof value.value === "string") return true;
  return (
    value.type === "NewExpression" &&
    value.callee.type === "Identifier" &&
    BUILT_IN_NAMES.has(value.callee.name)
  );
}

function builtInFields(classNode) {
  const fields = new Set();
  for (const element of classNode.body.body) {
    if (element.static) continue;
    if (element.type === "PropertyDefinition" && element.key?.type === "Identifier") {
      if (isBuiltInType(element.typeAnnotation) || isBuiltInValue(element.value)) {
        fields.add(element.key.name);
      }
    }
    if (element.type === "MethodDefinition" && element.kind === "constructor") {
      for (const param of element.value.params) {
        if (param.type !== "TSParameterProperty") continue;
        const target =
          param.parameter.type === "AssignmentPattern" ? param.parameter.left : param.parameter;
        if (target.type === "Identifier" && isBuiltInType(target.typeAnnotation)) {
          fields.add(target.name);
        }
      }
    }
  }
  return fields;
}

function thisMember(node) {
  if (
    node?.type !== "MemberExpression" ||
    node.computed ||
    node.object?.type !== "ThisExpression" ||
    node.property?.type !== "Identifier"
  ) {
    return null;
  }
  return node.property.name;
}

function collaboratorCall(node, scope) {
  if (node?.type !== "CallExpression") return null;
  const callee = node.callee;
  if (callee?.type !== "MemberExpression" || callee.computed) return null;
  const method = callee.property?.type === "Identifier" ? callee.property.name : "()";
  const object = callee.object;
  const field = thisMember(object);
  if (field) {
    if (
      field === "logger" ||
      field === "uow" ||
      scope.methods.has(field) ||
      scope.builtIns.has(field)
    ) {
      return null;
    }
    return `this.${field}.${method}`;
  }
  if (object?.type !== "CallExpression") return null;
  const resolver = thisMember(object.callee);
  if (!resolver || resolver === "logger" || resolver === "uow" || BUILT_INS.has(method)) {
    return null;
  }
  if (scope.methods.has(resolver) && !scope.resolvers.has(resolver)) return null;
  return `this.${resolver}().${method}`;
}

function searchCall(node, scope) {
  let found = null;
  walkOwn(node, (child) => {
    if (found) return;
    found = collaboratorCall(child, scope) ?? callbackReach(child, scope);
  });
  return found;
}

function callbackReach(node, scope) {
  if (node?.type !== "CallExpression") return null;
  for (const argument of node.arguments) {
    if (!isFunction(argument)) continue;
    const found = reach(argument, scope);
    if (found) return found;
  }
  return null;
}

function reach(fn, scope) {
  let found =
    fn.type === "ArrowFunctionExpression" && fn.expression
      ? returnedCollaborator(fn.body, scope)
      : null;
  if (found) return found;
  walkOwn(fn.body, (node) => {
    if (found) return;
    if (node.type === "AwaitExpression") found = searchCall(node.argument, scope);
    else if (node.type === "ReturnStatement" && node.argument) {
      found = returnedCollaborator(node.argument, scope);
    } else found = callbackReach(node, scope);
  });
  return found;
}

function returnedCollaborator(node, scope) {
  const direct = collaboratorCall(node, scope);
  if (direct) return direct;
  if (node?.type === "AwaitExpression") return collaboratorCall(node.argument, scope);
  return null;
}

function returnsThisField(fn, methods) {
  if (fn.async || fn.params.length > 0) return false;
  const field = (node) => {
    const name = thisMember(node) ?? thisMember(node?.type === "CallExpression" && node.callee);
    return Boolean(name) && !methods.has(name);
  };
  if (fn.type === "ArrowFunctionExpression" && fn.expression) return field(fn.body);
  let found = false;
  walkOwn(fn.body, (node) => {
    if (!found && node.type === "ReturnStatement") found = field(node.argument);
  });
  return found;
}

function isThisCall(node, name) {
  if (node?.type !== "CallExpression") return false;
  const callee = node.callee;
  return (
    callee?.type === "MemberExpression" &&
    !callee.computed &&
    callee.object?.type === "ThisExpression" &&
    callee.property?.type === "Identifier" &&
    callee.property.name === name
  );
}

function returnsOrAwaitsMethod(fn, name) {
  const returned = (node) =>
    isThisCall(node, name) || (node?.type === "AwaitExpression" && isThisCall(node.argument, name));
  if (fn.type === "ArrowFunctionExpression" && fn.expression) return returned(fn.body);
  let found = false;
  walkOwn(fn.body, (node) => {
    if (found) return;
    if (node.type === "AwaitExpression") found = containsCall(node.argument, name);
    else if (node.type === "ReturnStatement") found = returned(node.argument);
  });
  return found;
}

function containsCall(node, name) {
  let found = false;
  walkOwn(node, (child) => {
    if (found || child.type !== "CallExpression") return;
    const callee = child.callee;
    if (
      callee?.type === "MemberExpression" &&
      !callee.computed &&
      callee.object?.type === "ThisExpression" &&
      callee.property?.type === "Identifier" &&
      callee.property.name === name
    ) {
      found = true;
    }
  });
  return found;
}

function functionName(element) {
  if (element.computed || element.key?.type !== "Identifier") return null;
  return element.key.name;
}

module.exports = {
  meta: {
    type: "problem",
    docs: {
      description: "a transaction does not call another service that takes a pooled connection",
    },
    schema: [],
    messages: {
      pool: "{{name}} is called inside uow.run and reaches {{via}}. Move it before the transaction: that read checks out a second pooled connection, so concurrent calls can deadlock the pool",
    },
  },
  create(context) {
    return {
      "ClassDeclaration, ClassExpression"(node) {
        const methods = new Map();
        for (const element of node.body.body) {
          if (element.static) continue;
          if (element.type === "MethodDefinition" && element.value) {
            const name = functionName(element);
            if (name) methods.set(name, element.value);
          } else if (
            element.type === "PropertyDefinition" &&
            element.value &&
            (element.value.type === "ArrowFunctionExpression" ||
              element.value.type === "FunctionExpression")
          ) {
            const name = functionName(element);
            if (name) methods.set(name, element.value);
          }
        }
        const names = new Set(methods.keys());
        const resolvers = new Set(
          [...methods].filter(([, fn]) => returnsThisField(fn, names)).map(([name]) => name),
        );
        const scope = { methods: names, resolvers, builtIns: builtInFields(node) };
        const reason = new Map();
        for (const [name, fn] of methods) {
          if (resolvers.has(name)) continue;
          const hit = reach(fn, scope);
          if (hit) reason.set(name, hit);
        }
        let grew = true;
        while (grew) {
          grew = false;
          for (const [name, fn] of methods) {
            if (reason.has(name)) continue;
            for (const [other, via] of reason) {
              if (!returnsOrAwaitsMethod(fn, other)) continue;
              reason.set(name, `this.${other}, which reaches ${via}`);
              grew = true;
              break;
            }
          }
        }
        walkClass(node.body, (call) => {
          if (call.type !== "CallExpression" || !insideUowRun(call) || !awaitedOrReturned(call)) {
            return;
          }
          const direct = collaboratorCall(call, scope);
          if (direct) {
            context.report({ node: call, messageId: "pool", data: { name: direct, via: direct } });
            return;
          }
          const callee = call.callee;
          if (
            callee?.type !== "MemberExpression" ||
            callee.computed ||
            callee.object?.type !== "ThisExpression" ||
            callee.property?.type !== "Identifier"
          ) {
            return;
          }
          const via = reason.get(callee.property.name);
          if (!via) return;
          context.report({
            node: call,
            messageId: "pool",
            data: { name: `this.${callee.property.name}`, via },
          });
        });
      },
    };
  },
};

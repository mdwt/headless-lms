"use strict";

const READ_METHODS = new Set(["GET"]);
const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const READ_KINDS = new Set(["read"]);
const WRITE_KINDS = new Set(["write", "destructive"]);

const exceptionSchema = {
  type: "object",
  properties: {
    exceptions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          method: { type: "string" },
          url: { type: "string" },
          tool: { type: "string" },
          reason: { type: "string", minLength: 1 },
        },
        required: ["reason"],
        additionalProperties: false,
      },
    },
  },
  additionalProperties: false,
};

function propertyOf(object, name) {
  if (!object || object.type !== "ObjectExpression") {
    return null;
  }
  for (const property of object.properties) {
    if (
      property.type === "Property" &&
      !property.computed &&
      ((property.key.type === "Identifier" && property.key.name === name) ||
        (property.key.type === "Literal" && property.key.value === name))
    ) {
      return property.value;
    }
  }
  return null;
}

function stringOf(node) {
  if (!node) {
    return null;
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return node.quasis[0].value.cooked;
  }
  return null;
}

function chainOf(node) {
  const names = [];
  let current = node;
  while (current.type === "MemberExpression") {
    if (current.computed || current.property.type !== "Identifier") {
      return null;
    }
    names.unshift(current.property.name);
    current = current.object;
  }
  if (current.type === "Identifier") {
    names.unshift(current.name);
    return names;
  }
  if (current.type === "ThisExpression") {
    names.unshift("this");
    return names;
  }
  return null;
}

function containerPath(chain, aliases) {
  if (!chain) {
    return null;
  }
  const [root, ...rest] = chain;
  if (root === "container") {
    return rest;
  }
  if (aliases.has(root)) {
    return [...aliases.get(root), ...rest];
  }
  const at = rest.indexOf("container");
  return at === -1 ? null : rest.slice(at + 1);
}

function collectAliases(program) {
  const aliases = new Map();
  const declarators = [];
  (function walk(node) {
    if (!node || typeof node.type !== "string") {
      return;
    }
    if (node.type === "VariableDeclarator" && node.init) {
      declarators.push(node);
    }
    for (const key of Object.keys(node)) {
      if (key === "parent") {
        continue;
      }
      const value = node[key];
      if (Array.isArray(value)) {
        value.forEach(walk);
      } else if (value && typeof value.type === "string") {
        walk(value);
      }
    }
  })(program);
  let changed = true;
  while (changed) {
    changed = false;
    for (const declarator of declarators) {
      const path = containerPath(chainOf(declarator.init), aliases);
      if (!path) {
        continue;
      }
      if (declarator.id.type === "Identifier") {
        if (!aliases.has(declarator.id.name)) {
          aliases.set(declarator.id.name, path);
          changed = true;
        }
      } else if (declarator.id.type === "ObjectPattern") {
        for (const property of declarator.id.properties) {
          if (
            property.type !== "Property" ||
            property.computed ||
            property.key.type !== "Identifier" ||
            property.value.type !== "Identifier"
          ) {
            continue;
          }
          if (!aliases.has(property.value.name)) {
            aliases.set(property.value.name, [...path, property.key.name]);
            changed = true;
          }
        }
      }
    }
  }
  return aliases;
}

function collectHelpers(program) {
  const helpers = new Map();
  for (const statement of program.body) {
    const declaration =
      statement.type === "ExportNamedDeclaration" ? statement.declaration : statement;
    if (!declaration) {
      continue;
    }
    if (declaration.type === "FunctionDeclaration" && declaration.id) {
      helpers.set(declaration.id.name, declaration);
    }
    if (declaration.type === "VariableDeclaration") {
      for (const declarator of declaration.declarations) {
        if (declarator.id.type === "Identifier" && isFunction(declarator.init)) {
          helpers.set(declarator.id.name, declarator.init);
        }
      }
    }
  }
  return helpers;
}

function computedOnContainer(node, aliases) {
  let current = node;
  while (current.type === "MemberExpression") {
    if (current.computed && containerPath(chainOf(current.object), aliases) !== null) {
      return true;
    }
    current = current.object;
  }
  return false;
}

function containerCalls(fn, { aliases, helpers }) {
  const calls = [];
  const visited = new Set();
  const record = (node, path) => {
    const query = path[0] === "queries";
    if (!query || path.length === 3) {
      calls.push({ node, query, name: path.join(".") });
    }
  };
  function walkFunction(target) {
    if (!target || visited.has(target)) {
      return;
    }
    visited.add(target);
    walk(target.body, target);
  }
  function walk(node, parent) {
    if (!node || typeof node.type !== "string") {
      return;
    }
    if (node.type === "CallExpression") {
      if (node.callee.type === "MemberExpression") {
        const path = containerPath(chainOf(node.callee), aliases);
        if (path && path.length >= 2) {
          record(node, path);
        }
      } else if (node.callee.type === "Identifier" && helpers.has(node.callee.name)) {
        walkFunction(helpers.get(node.callee.name));
      }
    }
    if (node.type === "MemberExpression" && !(parent && parent.type === "MemberExpression")) {
      const isCallee = parent && parent.type === "CallExpression" && parent.callee === node;
      if (computedOnContainer(node, aliases)) {
        calls.push({ node, opaque: true });
      } else if (!isCallee) {
        const path = containerPath(chainOf(node), aliases);
        if (path && path.length >= 2) {
          record(node, path);
        }
      }
    }
    for (const key of Object.keys(node)) {
      if (key === "parent") {
        continue;
      }
      const value = node[key];
      if (Array.isArray(value)) {
        value.forEach((child) => walk(child, node));
      } else if (value && typeof value.type === "string") {
        walk(value, node);
      }
    }
  }
  walkFunction(fn);
  return calls.sort((a, b) => a.node.range[0] - b.node.range[0]);
}

function isFunction(node) {
  return node && (node.type === "ArrowFunctionExpression" || node.type === "FunctionExpression");
}

function isEmptySchema(node) {
  if (node.type === "Identifier" && node.name === "undefined") {
    return true;
  }
  if (
    node.type === "CallExpression" &&
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.object.type === "Identifier" &&
    node.callee.object.name === "z" &&
    node.callee.property.type === "Identifier"
  ) {
    const name = node.callee.property.name;
    if (name === "void" || name === "null" || name === "undefined") {
      return true;
    }
    if (name === "object") {
      const [shape] = node.arguments;
      return (
        shape !== undefined && shape.type === "ObjectExpression" && shape.properties.length === 0
      );
    }
  }
  return false;
}

function routeReturnsResource(schema) {
  const response = propertyOf(schema, "response");
  if (!response || response.type !== "ObjectExpression") {
    return false;
  }
  return response.properties.some((property) => {
    if (property.type !== "Property" || property.computed) {
      return false;
    }
    const status = Number(property.key.type === "Literal" ? property.key.value : property.key.name);
    return status >= 200 && status < 300 && !isEmptySchema(property.value);
  });
}

function endpointOf(call) {
  const callee = call.callee;
  const [definition] = call.arguments;
  if (!definition || definition.type !== "ObjectExpression") {
    return null;
  }
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier" &&
    callee.property.name === "route"
  ) {
    const method = stringOf(propertyOf(definition, "method"));
    const url = stringOf(propertyOf(definition, "url"));
    const handler = propertyOf(definition, "handler");
    if (!method || !isFunction(handler)) {
      return null;
    }
    const upper = method.toUpperCase();
    return {
      side: READ_METHODS.has(upper) ? "read" : WRITE_METHODS.has(upper) ? "write" : null,
      label: `${upper} ${url ?? "?"}`,
      returnsResource: routeReturnsResource(propertyOf(definition, "schema")),
      matches: (exception) =>
        exception.method !== undefined &&
        exception.method.toUpperCase() === upper &&
        exception.url === url,
      fn: handler,
    };
  }
  if (callee.type === "Identifier" && callee.name === "defineTool") {
    const name = stringOf(propertyOf(definition, "name"));
    const kind = stringOf(propertyOf(definition, "kind"));
    const fn = propertyOf(definition, "call");
    if (!kind || !isFunction(fn)) {
      return null;
    }
    const output = propertyOf(definition, "output");
    return {
      side: READ_KINDS.has(kind) ? "read" : WRITE_KINDS.has(kind) ? "write" : null,
      label: `tool ${name ?? "?"}`,
      returnsResource: output !== null && !isEmptySchema(output),
      matches: (exception) => exception.tool !== undefined && exception.tool === name,
      fn,
    };
  }
  return null;
}

function endpointRule({ side, description, messages, check }) {
  return {
    meta: {
      type: "problem",
      docs: { description },
      schema: [exceptionSchema],
      messages,
    },
    create(context) {
      const exceptions = context.options[0]?.exceptions ?? [];
      let file = { aliases: new Map(), helpers: new Map() };
      return {
        Program(program) {
          file = { aliases: collectAliases(program), helpers: collectHelpers(program) };
        },
        CallExpression(node) {
          const endpoint = endpointOf(node);
          if (!endpoint || endpoint.side !== side) {
            return;
          }
          if (exceptions.some((exception) => endpoint.matches(exception))) {
            return;
          }
          const calls = containerCalls(endpoint.fn, file);
          for (const call of calls.filter((one) => one.opaque)) {
            context.report({
              node: call.node,
              messageId: "opaque",
              data: { endpoint: endpoint.label },
            });
          }
          check(
            context,
            endpoint,
            calls.filter((one) => !one.opaque),
          );
        },
      };
    },
  };
}

const OPAQUE =
  "{{endpoint}} reaches the container through a computed member. Name the query or command it calls, so the rule can see it.";

const LIMITS =
  " The rule follows calls into functions declared in the same file and container aliases bound in it; a container passed under another name or reached from another module is not seen.";

const getCallsOneQuery = endpointRule({
  side: "read",
  description:
    "a GET route or a read MCP tool calls exactly one query and no service (docs/api-design.md, the short rule for agents)." +
    LIMITS,
  messages: {
    opaque: OPAQUE,
    none: "{{endpoint}} calls no query. A read calls exactly one member of `container.queries.<context>` (docs/api-design.md).",
    many: "{{endpoint}} calls {{count}} queries. A read calls exactly one query; join what else it needs in that query's SQL (docs/api-design.md, rule 3).",
    service:
      "{{endpoint}} calls `container.{{name}}`. A read takes its data from one query, never from a service (docs/api-design.md, rule 4).",
  },
  check(context, endpoint, calls) {
    const queries = calls.filter((call) => call.query);
    for (const call of calls.filter((one) => !one.query)) {
      context.report({
        node: call.node,
        messageId: "service",
        data: { endpoint: endpoint.label, name: call.name },
      });
    }
    if (queries.length === 0) {
      context.report({ node: endpoint.fn, messageId: "none", data: { endpoint: endpoint.label } });
    } else if (queries.length > 1) {
      context.report({
        node: queries[1].node,
        messageId: "many",
        data: { endpoint: endpoint.label, count: String(queries.length) },
      });
    }
  },
});

const commandNotQuery = endpointRule({
  side: "write",
  description:
    "a POST, PUT, PATCH or DELETE route, or a write MCP tool, calls one command first and then at most one query (docs/api-design.md, the short rule for agents)." +
    LIMITS,
  messages: {
    opaque: OPAQUE,
    none: "{{endpoint}} calls no command. A write calls one context's command (docs/api-design.md).",
    queryFirst:
      "{{endpoint}} calls `container.{{name}}` before its command. A write calls the command first and may then read the result back with one query (docs/api-design.md, rule 4).",
    manyCommands:
      "{{endpoint}} calls a second command, `container.{{name}}`. A write calls one context's command; a command that needs another context calls it itself (docs/api-design.md, rule 1).",
    manyQueries:
      "{{endpoint}} calls {{count}} queries. A write reads its result back with at most one query (docs/api-design.md).",
    noReadBack:
      "{{endpoint}} returns a resource without reading it back. A write that returns a resource calls its command and then the one query that reads the resource, never a view built by the service (docs/api-design.md, rule 4).",
  },
  check(context, endpoint, calls) {
    const commands = calls.filter((call) => !call.query);
    const queries = calls.filter((call) => call.query);
    if (commands.length === 0) {
      context.report({ node: endpoint.fn, messageId: "none", data: { endpoint: endpoint.label } });
      return;
    }
    const first = commands[0].node.range[0];
    for (const call of queries.filter((one) => one.node.range[0] < first)) {
      context.report({
        node: call.node,
        messageId: "queryFirst",
        data: { endpoint: endpoint.label, name: call.name },
      });
    }
    for (const call of commands.slice(1)) {
      context.report({
        node: call.node,
        messageId: "manyCommands",
        data: { endpoint: endpoint.label, name: call.name },
      });
    }
    if (queries.length > 1) {
      context.report({
        node: queries[1].node,
        messageId: "manyQueries",
        data: { endpoint: endpoint.label, count: String(queries.length) },
      });
    }
    if (endpoint.returnsResource && queries.length === 0) {
      context.report({
        node: endpoint.fn,
        messageId: "noReadBack",
        data: { endpoint: endpoint.label },
      });
    }
  },
});

module.exports = { getCallsOneQuery, commandNotQuery };

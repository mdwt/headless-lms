export type Schema = {
  $ref?: string;
  type?: string;
  format?: string;
  enum?: unknown[];
  nullable?: boolean;
  description?: string;
  default?: unknown;
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  additionalProperties?: boolean | Schema;
  anyOf?: Schema[];
  oneOf?: Schema[];
  allOf?: Schema[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number | boolean;
  minItems?: number;
  maxItems?: number;
  pattern?: string;
};

type Media = Record<string, { schema?: Schema }>;

export type Parameter = {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: Schema;
};

export type Operation = {
  operationId?: string;
  summary?: string;
  description?: string;
  tags?: string[];
  parameters?: Parameter[];
  requestBody?: { required?: boolean; description?: string; content?: Media };
  responses?: Record<string, { description?: string; content?: Media }>;
};

export type OpenApiDocument = {
  paths: Record<string, Record<string, Operation>>;
  components?: { schemas?: Record<string, Schema> };
};

export type OperationMarkdownOptions = {
  specUrl: string;
  maxDepth?: number;
  responseFields?: boolean;
};

type Context = {
  document: OpenApiDocument;
  request: boolean;
  maxDepth: number;
  named: Set<string>;
  cut: boolean;
};

type Field = { name: string; schema: Schema; required: boolean };

type Nested = { fields: Field[] } | { variants: Schema[] } | undefined;

const refPrefix = "#/components/schemas/";
const safeInteger = 9007199254740991;
const enumLimit = 24;
const placeholderDescription = "Default Response";

const code = (value: unknown) => `\`${typeof value === "string" ? value : JSON.stringify(value)}\``;

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();

function refName(schema: Schema) {
  return schema.$ref?.startsWith(refPrefix) ? schema.$ref.slice(refPrefix.length) : undefined;
}

function isComposite(schema: Schema) {
  return Boolean(
    schema.properties ||
    schema.items ||
    schema.anyOf ||
    schema.oneOf ||
    schema.allOf ||
    typeof schema.additionalProperties === "object",
  );
}

function resolve(schema: Schema, ctx: Context): Schema {
  const name = refName(schema);
  if (name === undefined) {
    return schema;
  }
  const target = ctx.document.components?.schemas?.[name];
  if (!target || isComposite(target)) {
    ctx.named.add(name);
    return {};
  }
  return resolve(target, ctx);
}

function flatten(schema: Schema, ctx: Context): Schema {
  const resolved = resolve(schema, ctx);
  const parts = resolved.allOf;
  if (!parts) {
    return resolved;
  }
  const own: Schema = { ...resolved, allOf: undefined };
  return parts.reduce<Schema>((merged, part) => {
    const next = flatten(part, ctx);
    return {
      ...next,
      ...merged,
      description: merged.description ?? next.description,
      properties:
        merged.properties || next.properties
          ? { ...next.properties, ...merged.properties }
          : undefined,
      required: [...(next.required ?? []), ...(merged.required ?? [])],
    };
  }, own);
}

function namedRef(schema: Schema, ctx: Context): string | undefined {
  const name = refName(schema);
  if (name !== undefined) {
    resolve(schema, ctx);
    return ctx.named.has(name) ? name : undefined;
  }
  if (schema.allOf?.length === 1 && !schema.properties) {
    return namedRef(schema.allOf[0], ctx);
  }
  return undefined;
}

function variantsOf(schema: Schema) {
  return schema.anyOf ?? schema.oneOf;
}

function enumLabel(type: string | undefined, values: unknown[]) {
  const unique = [...new Set(values)].filter((value) => value !== null);
  const shown = unique.slice(0, enumLimit).map(code).join(", ");
  const more = unique.length > enumLimit ? `, and ${unique.length - enumLimit} more values` : "";
  const name = type ?? "value";
  return unique.length === 1 ? `${name}, always ${shown}` : `${name}, one of ${shown}${more}`;
}

function baseLabel(schema: Schema, ctx: Context): string {
  const named = namedRef(schema, ctx);
  if (named !== undefined) {
    return code(named);
  }
  const flat = flatten(schema, ctx);
  const variants = variantsOf(flat);
  if (variants) {
    const flats = variants.map((variant) => flatten(variant, ctx));
    if (flats.every((variant) => variant.enum && variant.type === flats[0].type)) {
      return enumLabel(
        flats[0].type,
        flats.flatMap((variant) => variant.enum ?? []),
      );
    }
    return [...new Set(variants.map((variant) => baseLabel(variant, ctx)))].join(" or ");
  }
  if (flat.enum) {
    return enumLabel(flat.type, flat.enum);
  }
  if (flat.type === "array") {
    const items = flat.items ? baseLabel(flat.items, ctx) : "any";
    return items === "object" ? "array of objects" : `array of ${items}`;
  }
  if (flat.type === "object" || flat.properties) {
    const values = flat.additionalProperties;
    if (!flat.properties && typeof values === "object" && Object.keys(values).length > 0) {
      const label = baseLabel(values, ctx);
      return `object, each key maps to ${label === "object" ? "an object" : label}`;
    }
    return "object";
  }
  if (flat.type) {
    return flat.format ? `${flat.format} ${flat.type}` : flat.type;
  }
  return "any";
}

function range(min: number | undefined, max: number | undefined, unit: [string, string] | null) {
  const noun = (count: number) => (unit ? ` ${count === 1 ? unit[0] : unit[1]}` : "");
  if (min !== undefined && max !== undefined) {
    return min === max ? `exactly ${min}${noun(min)}` : `${min} to ${max}${noun(max)}`;
  }
  if (max !== undefined) {
    return unit ? `up to ${max}${noun(max)}` : `max ${max}`;
  }
  if (min !== undefined && min > 0) {
    return unit ? `at least ${min}${noun(min)}` : `min ${min}`;
  }
  if (min !== undefined) {
    return unit ? undefined : `min ${min}`;
  }
  return undefined;
}

function limits(schema: Schema, ctx: Context): string[] {
  const flat = flatten(schema, ctx);
  const out: (string | undefined)[] = [];
  if (flat.type === "string" && !flat.enum) {
    out.push(range(flat.minLength, flat.maxLength, ["character", "characters"]));
    if (flat.pattern && !flat.format) {
      out.push(`pattern ${code(flat.pattern)}`);
    }
  }
  if (flat.type === "integer" || flat.type === "number") {
    const max = flat.maximum === safeInteger ? undefined : flat.maximum;
    if (flat.exclusiveMinimum === true && flat.minimum !== undefined) {
      out.push(`greater than ${flat.minimum}`, range(undefined, max, null));
    } else if (typeof flat.exclusiveMinimum === "number") {
      out.push(`greater than ${flat.exclusiveMinimum}`, range(undefined, max, null));
    } else {
      out.push(range(flat.minimum === -safeInteger ? undefined : flat.minimum, max, null));
    }
  }
  if (flat.type === "array") {
    out.push(range(flat.minItems, flat.maxItems, ["item", "items"]));
  }
  if (flat.default !== undefined) {
    out.push(`default ${code(JSON.stringify(flat.default))}`);
  }
  return out.filter((entry): entry is string => Boolean(entry));
}

function typeLabel(schema: Schema, ctx: Context, flag = "") {
  const flat = flatten(schema, ctx);
  const nullable = flat.nullable || schema.nullable ? "nullable" : "";
  return [baseLabel(schema, ctx), nullable, flag, ...(ctx.request ? limits(schema, ctx) : [])]
    .filter(Boolean)
    .join(", ");
}

function descriptionOf(schema: Schema, ctx: Context) {
  if (schema.description) {
    return oneLine(schema.description);
  }
  if (namedRef(schema, ctx) !== undefined) {
    return "";
  }
  const { description } = flatten(schema, ctx);
  return description ? oneLine(description) : "";
}

function nestedOf(schema: Schema, ctx: Context): Nested {
  if (namedRef(schema, ctx) !== undefined) {
    return undefined;
  }
  const flat = flatten(schema, ctx);
  if (flat.properties) {
    const required = new Set(flat.required ?? []);
    return {
      fields: Object.entries(flat.properties).map(([name, property]) => ({
        name,
        schema: property,
        required: required.has(name),
      })),
    };
  }
  if (flat.items) {
    return nestedOf(flat.items, ctx);
  }
  if (typeof flat.additionalProperties === "object") {
    return nestedOf(flat.additionalProperties, ctx);
  }
  const variants = variantsOf(flat)?.filter((variant) => nestedOf(variant, ctx) !== undefined);
  return variants && variants.length > 0 ? { variants } : undefined;
}

function nestedLines(nested: Nested, depth: number, indent: number, ctx: Context): string[] {
  if (!nested) {
    return [];
  }
  if ("fields" in nested) {
    return nested.fields.flatMap((field) => fieldLines(field, depth, indent, ctx));
  }
  const pad = "  ".repeat(indent);
  const sets = nested.variants.map((variant) => {
    const inner = nestedOf(variant, ctx);
    return inner && "fields" in inner ? inner.fields : undefined;
  });
  const key = (field: Field) => JSON.stringify([field.name, field.required, field.schema]);
  const [first, ...rest] = sets;
  const shared = new Set(
    first && rest.length > 0 && rest.every(Boolean)
      ? first.map(key).filter((id) => rest.every((fields) => fields?.some((f) => key(f) === id)))
      : [],
  );
  const common = (first ?? []).filter((field) => shared.has(key(field)));
  return [
    ...(common.length > 0
      ? [
          `${pad}- Every variant`,
          ...common.flatMap((field) => fieldLines(field, depth, indent + 1, ctx)),
        ]
      : []),
    ...nested.variants.flatMap((variant, index) => {
      const description = descriptionOf(variant, ctx);
      const fields = sets[index];
      const inner: Nested = fields
        ? { fields: fields.filter((field) => !shared.has(key(field))) }
        : nestedOf(variant, ctx);
      return [
        `${pad}- Variant ${index + 1}${description ? `: ${description}` : ""}`,
        ...nestedLines(inner, depth, indent + 1, ctx),
      ];
    }),
  ];
}

function summaryOf(nested: Nested, ctx: Context) {
  ctx.cut = true;
  if (nested && "fields" in nested) {
    return `Fields: ${nested.fields.map(({ name }) => code(name)).join(", ")}.`;
  }
  return nested ? `${nested.variants.length} variants.` : "";
}

function fieldLines(field: Field, depth: number, indent: number, ctx: Context): string[] {
  const flag = ctx.request ? (field.required ? "required" : "") : field.required ? "" : "optional";
  const label = typeLabel(field.schema, ctx, flag);
  const nested = nestedOf(field.schema, ctx);
  const deeper = nested && depth + 1 >= ctx.maxDepth;
  const text = [descriptionOf(field.schema, ctx), deeper ? summaryOf(nested, ctx) : ""]
    .filter(Boolean)
    .join(" ");
  return [
    `${"  ".repeat(indent)}- ${code(field.name)} (${label})${text ? `: ${text}` : ""}`,
    ...(deeper ? [] : nestedLines(nested, depth + 1, indent + 1, ctx)),
  ];
}

function bodyLines(schema: Schema, ctx: Context, said = ""): string[] {
  const nested = nestedOf(schema, ctx);
  const label = typeLabel(schema, ctx);
  const own = descriptionOf(schema, ctx);
  const description = own === said ? "" : own;
  const lead =
    nested && "variants" in nested
      ? "One of the following objects."
      : label === "object"
        ? ""
        : `${label.charAt(0).toUpperCase()}${label.slice(1)}.`;
  const intro = [lead, description].filter(Boolean).join(" ");
  return [...(intro ? [intro, ""] : []), ...nestedLines(nested, 0, 0, ctx)];
}

function mediaOf(content: Media | undefined) {
  const [type] = Object.keys(content ?? {});
  return type === undefined ? undefined : { type, schema: content?.[type].schema };
}

function cell(text: string) {
  return text.replace(/\|/g, "\\|");
}

function parameterLines(parameters: Parameter[], ctx: Context) {
  if (parameters.length === 0) {
    return [];
  }
  return [
    "## Parameters",
    "",
    "| Name | In | Type | Required | Description |",
    "| --- | --- | --- | --- | --- |",
    ...parameters.map((parameter) => {
      const schema = parameter.schema ?? {};
      const description = parameter.description
        ? oneLine(parameter.description)
        : descriptionOf(schema, ctx);
      return `| ${[
        code(parameter.name),
        parameter.in,
        typeLabel(schema, ctx),
        parameter.required ? "yes" : "no",
        description,
      ]
        .map(cell)
        .join(" | ")} |`;
    }),
    "",
  ];
}

function requestLines(operation: Operation, ctx: Context) {
  const media = mediaOf(operation.requestBody?.content);
  if (!media) {
    return [];
  }
  const description = operation.requestBody?.description;
  return [
    "## Request body",
    "",
    `${code(media.type)}, ${operation.requestBody?.required ? "required" : "optional"}.${description ? ` ${oneLine(description)}` : ""}`,
    "",
    ...(media.schema ? [...bodyLines(media.schema, ctx), ""] : []),
  ];
}

function statusText(description: string | undefined) {
  return description && description !== placeholderDescription ? oneLine(description) : "";
}

function responseLines(operation: Operation, ctx: Context, fields: boolean) {
  const responses = Object.entries(operation.responses ?? {});
  if (responses.length === 0) {
    return [];
  }
  const lines = ["## Responses", ""];
  const errors = new Map<string, string[]>();
  const described: string[] = [];

  for (const [status, response] of responses) {
    const media = mediaOf(response.content);
    const text = statusText(response.description);
    if (!status.startsWith("2")) {
      const shape = media?.schema ? nestedOf(media.schema, ctx) : undefined;
      const names =
        shape && "fields" in shape ? shape.fields.map(({ name }) => code(name)).join(", ") : "";
      if (text) {
        described.push(`- ${code(status)}: ${text}`);
      }
      errors.set(names, [...(errors.get(names) ?? []), code(status)]);
      continue;
    }
    const type = media && status !== "204" ? ` ${code(media.type)}` : " no body";
    lines.push(`### ${status}`, "", `${text ? `${text} ` : ""}Returns${type}.`, "");
    if (!media?.schema || status === "204") {
      continue;
    }
    if (fields) {
      lines.push(...bodyLines(media.schema, ctx, text), "");
    } else {
      const label = baseLabel(media.schema, ctx);
      const shape = nestedOf(media.schema, ctx);
      lines.push(
        `${label.charAt(0).toUpperCase()}${label.slice(1)}. ${summaryOf(shape, ctx)}`.trim(),
        "",
      );
    }
  }

  if (errors.size > 0) {
    lines.push("### Errors", "");
    for (const [names, statuses] of errors) {
      lines.push(`- ${statuses.join(", ")}: ${names ? `JSON object with ${names}` : "no body"}`);
    }
    lines.push(...described, "");
  }
  return lines;
}

export function findOperation(document: OpenApiDocument, path: string, method: string) {
  return document.paths[path]?.[method.toLowerCase()];
}

export function operationMarkdown(
  document: OpenApiDocument,
  target: { path: string; method: string },
  options: OperationMarkdownOptions,
) {
  const operation = findOperation(document, target.path, target.method);
  const method = target.method.toLowerCase();
  const lines = [`\`${method.toUpperCase()} ${target.path}\``, ""];
  if (!operation) {
    return [...lines, `Request and response schemas: ${options.specUrl}`].join("\n");
  }

  const ctx: Context = {
    document,
    request: true,
    maxDepth: options.maxDepth ?? 3,
    named: new Set(),
    cut: false,
  };

  if (operation.description) {
    lines.push(operation.description.trim(), "");
  }
  lines.push(...parameterLines(operation.parameters ?? [], ctx), ...requestLines(operation, ctx));
  ctx.request = false;
  lines.push(...responseLines(operation, ctx, options.responseFields ?? true));

  const notes = [
    `Complete schemas: ${options.specUrl}, at \`paths["${target.path}"].${method}\`.`,
    ...(ctx.cut ? ["Nested objects listed by field name only are defined there in full."] : []),
    ...[...ctx.named].map(
      (name) => `${code(name)} is defined at \`${refPrefix}${name}\` in the same document.`,
    ),
  ];
  return [...lines, notes.join(" ")].join("\n");
}

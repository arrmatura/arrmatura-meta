import { capitalize, isRecord } from "ultimus";
import type { Model, Spec } from "../types.ts";

/** A GraphQL name: what a type, field and enum value must match. */
const NAME = /^[_A-Za-z]\w*$/;

/** The intrinsic and format types of a spec as GraphQL scalars; `null`, `unknown` and anything open are `JSON`. */
const SCALAR: Record<string, string> = {
  string: "String",
  email: "String",
  url: "String",
  date: "String",
  isoDate: "String",
  number: "Float",
  int: "Int",
  boolean: "Boolean",
};

/** A note as a GraphQL description line before `indent`ed SDL; JSON's escapes are GraphQL's. */
const described = (note: unknown, indent = "") => (note ? [`${indent}${JSON.stringify(String(note))}`] : []);

/**
 * The GraphQL SDL of an API's operations (`{ id, effect, hint, input, output }`): a `read` one is a field of `Query`,
 * any other of `Mutation`, its input the one argument `input`, its output its type. A struct is an object `type` as an
 * output and an `input` type (`<Name>Input`, `<Name>` when it ends in `Input`) as an input; an enum of `.meta/enums` is a GraphQL `enum` when every value is
 * a GraphQL name, else `String`. What GraphQL cannot type (a union of different types, a map, an open record, a code
 * schema, `null`, `unknown`, a struct without fields, an open struct as an input) is the scalar `JSON`. An input field is non-null when `required`
 * with no `default`; every output is nullable, so one row that breaks the model nulls its field, not the reply.
 *
 * @param model The structs, primitives and code schemas the operations name.
 * @param enums The values of each enum of `.meta/enums`, by its name.
 */
export function graphqlSdl(model: Model, enums: Map<string, string[]>, items: Record<string, unknown>[]) {
  const { primitives, structs, functions } = model;
  const blocks: string[][] = [];
  /** The GraphQL name of each type written, by the source it came from, so two sources cannot share one name. */
  const names = new Map<string, string>();
  let usesJson = false;

  const json = () => {
    usesJson = true;
    return "JSON";
  };

  /** Claims `name` for `source`: true the first time, false when written already; another source's name throws. */
  const claim = (name: string, source: string) => {
    const owner = names.get(name);
    if (owner && owner !== source) throw new Error(`${source}: GraphQL type "${name}" is ${owner} already`);
    names.set(name, source);
    return !owner;
  };

  /** A struct's fields: its parent's (`pick`ed, optional when `partial`), then its own, which override; `$off` gone. */
  const fieldsOf = (name: string): Spec[] => {
    const struct = structs.get(name);
    if (!struct) throw new Error(`${name}: no struct`);
    if (struct.extends && !structs.has(struct.extends))
      throw new Error(`${name}: extends no struct "${struct.extends}"`);
    const parent = struct.extends
      ? fieldsOf(struct.extends)
          .filter((field) => !struct.pick || struct.pick.includes(field.id))
          .map((field) => (struct.partial ? { ...field, required: false } : field))
      : [];
    const fields = new Map([...parent, ...struct.fields.filter((field) => !field.$off)].map((f) => [f.id, f]));
    return [...fields.values()];
  };

  const enumRef = (where: string, id: string) => {
    const values = enums.get(id);
    if (!values) throw new Error(`${where}: no enum "${id}"`);
    if (!values.every((value) => NAME.test(value) && !["true", "false", "null"].includes(value))) return "String";
    const name = capitalize(id);
    if (claim(name, `enum ${id}`)) blocks.push([`enum ${name} {`, ...values.map((value) => `  ${value}`), "}"]);
    return name;
  };

  /** A struct that keeps unknown keys: `loose`, a `catchall`, or a parent's, unless `strict` (as Zod's `extend`). */
  const isOpen = (id: string): boolean => {
    const struct = structs.get(id);
    if (!struct || struct.strict) return false;
    return !!(struct.loose || struct.catchall || (struct.extends && isOpen(struct.extends)));
  };

  const structRef = (id: string, input: boolean): string => {
    const fields = fieldsOf(id);
    // A GraphQL input object takes its fields only, so an open struct's other keys could not be sent.
    if (!fields.length || (input && isOpen(id))) return json();
    const name = `${capitalize(id)}${input && !id.endsWith("Input") ? "Input" : ""}`;
    if (!claim(name, `struct ${id}${input ? " (input)" : ""}`)) return name;
    const block: string[] = [];
    blocks.push(block);
    const lines = fields.flatMap((field) => [
      ...described(field.hint ?? field.$comment, "  "),
      `  ${field.id}: ${typeOf(`${id}.${field.id}`, field, input, true)}`,
    ]);
    block.push(...described(structs.get(id)?.description), `${input ? "input" : "type"} ${name} {`, ...lines, "}");
    return name;
  };

  /** The type of one value of `spec`, before list and non-null. */
  const oneOf = (where: string, spec: Spec, input: boolean): string => {
    if (spec.const !== undefined)
      return SCALAR[typeof spec.const] ?? (typeof spec.const === "number" ? "Float" : json());
    if (Array.isArray(spec.typeSpec)) return "String";
    const typeSpec = typeof spec.typeSpec === "string" ? spec.typeSpec : "";
    switch (spec.type) {
      case "primitive":
        return oneOf(where, primitives.get(typeSpec) ?? { id: typeSpec, type: "unknown" }, input);
      case "enum":
        return enumRef(where, typeSpec);
      case "object":
        return structs.has(typeSpec) ? structRef(typeSpec, input) : json();
      case "union": {
        const parts = new Set(typeSpec.split("|").map((part) => namedOf(where, part, input)));
        return parts.size === 1 ? [...parts][0] : json();
      }
      default:
        return SCALAR[spec.type ?? "string"] ?? json();
    }
  };

  /** A union member or an operation's named schema: a struct, a primitive, an intrinsic; anything else `JSON`. */
  const namedOf = (where: string, id: string, input: boolean) => {
    if (structs.has(id)) return structRef(id, input);
    if (primitives.has(id)) return oneOf(where, primitives.get(id) as Spec, input);
    return SCALAR[id] ?? json();
  };

  /** The full type of `spec`: a list for `isMulti`, `JSON` for `isMap`; non-null for a required input `field`. */
  const typeOf = (where: string, spec: Spec, input: boolean, field: boolean) => {
    const one = spec.isMap ? json() : oneOf(where, spec, input);
    const many = spec.isMulti ? `[${one}${spec.nullable ? "" : "!"}]` : one;
    const nonNull = input && field && spec.required === true && spec.default === undefined && !spec.nullable;
    return `${many}${nonNull ? "!" : ""}`;
  };

  /** An operation's input or output, a schema name or a spec without `id`, as a spec. */
  const specOf = (where: string, value: unknown): Spec => {
    if (isRecord(value)) return { ...value, id: where } as Spec;
    if (typeof value !== "string") throw new Error(`${where}: expected a schema name or a spec`);
    if (structs.has(value)) return { id: where, type: "object", typeSpec: value };
    if (primitives.has(value)) return { id: where, type: "primitive", typeSpec: value };
    if (functions.has(value)) return { id: where, type: "unknown" };
    throw new Error(`${where}: "${value}" is no struct, primitive or schema of functions.json`);
  };

  const roots: Record<"Query" | "Mutation", string[]> = { Query: [], Mutation: [] };
  for (const { id, effect, hint, $comment, input, output } of items) {
    if (typeof id !== "string" || !NAME.test(id)) throw new Error(`${String(id)}: not a GraphQL name`);
    const inSpec = specOf(`${id}.input`, input);
    const hasInput = inSpec.type !== "null";
    const inType = hasInput ? typeOf(`${id}.input`, inSpec, true, false) : "";
    const required = inSpec.type === "object" && fieldsOf(String(inSpec.typeSpec)).some((f) => f.required === true);
    const args = hasInput ? `(input: ${inType}${required ? "!" : ""})` : "";
    roots[effect === "read" ? "Query" : "Mutation"].push(
      ...described(hint ?? $comment, "  "),
      `  ${id}${args}: ${typeOf(`${id}.output`, specOf(`${id}.output`, output), false, false)}`
    );
  }

  const rootBlocks = Object.entries(roots)
    .filter(([, lines]) => lines.length)
    .map(([root, lines]) => [`type ${root} {`, ...lines, "}"]);
  const scalars = usesJson ? [['"Any JSON value."', "scalar JSON"]] : [];
  return [...rootBlocks, ...blocks, ...scalars].map((lines) => lines.join("\n")).join("\n\n");
}

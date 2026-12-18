import { capitalize } from "ultimus";
import { NAMED, NORMALIZERS } from "../consts.ts";
import type { Model, Spec } from "../types.ts";
import { literalBody } from "./literalBody.ts";

const INTRINSIC: Record<string, string> = {
  string: "z.string()",
  number: "z.number()",
  int: "z.int()",
  boolean: "z.boolean()",
  null: "z.null()",
  unknown: "z.unknown()",
};

/** The string formats: their schema, given its argument (an error message, or a `url`'s options). */
const FORMAT: Record<string, (arg: string) => string> = {
  date: (arg) => `z.iso.datetime(${arg})`,
  isoDate: (arg) => `z.iso.date(${arg})`,
  email: (arg) => `z.email(${arg})`,
  url: (arg) => `z.url(${arg})`,
};

const limitCalls = ({ min, max, exclusiveMin, exclusiveMax, pattern, message }: Spec) =>
  [
    min === undefined ? "" : `.min(${min})`,
    exclusiveMin === undefined ? "" : `.gt(${exclusiveMin})`,
    max === undefined ? "" : `.max(${max})`,
    exclusiveMax === undefined ? "" : `.lt(${exclusiveMax})`,
    pattern === undefined ? "" : `.regex(/${literalBody(pattern)}/${message ? `, ${JSON.stringify(message)}` : ""})`,
  ].join("");

/** The hint, as `.describe`; with `readOnly` or `examples`, all three as one `.meta`. */
const describe = ({ hint, readOnly, examples }: Spec) => {
  if (readOnly === undefined && examples === undefined) return hint ? `.describe(${JSON.stringify(hint)})` : "";
  return `.meta(${JSON.stringify({ description: hint, readOnly, examples })})`;
};

/** An enum's inline `typeSpec`, its values `["a", "b"]`, as `z.enum`; a list on another type, or a blank value, throws. */
const inlineEnum = (where: string, { type, typeSpec }: Spec) => {
  if (!Array.isArray(typeSpec)) return undefined;
  if (type !== "enum") throw new Error(`${where}: a typeSpec list needs type "enum"`);
  if (!typeSpec.length || typeSpec.some((value) => typeof value !== "string" || !value.trim()))
    throw new Error(`${where}: a typeSpec list needs non-blank strings`);
  return `z.enum([${typeSpec.map((value) => JSON.stringify(value)).join(", ")}])`;
};

/**
 * Compiles specs of `model` to Zod source. It collects what the source names, for the module's imports: `enums`
 * (`Z<Name>` of the enum module), `refs` (`Z<Name>` of a struct or primitive) and `code` (ids of `functions.json`).
 * A spec that names nothing known throws, naming `where`.
 */
export function createSpecCompiler({ primitives, structs, functions }: Model) {
  const enums = new Set<string>();
  const refs = new Set<string>();
  const code = new Set<string>();

  /** `Z<Id>` of a struct or primitive; none for any other id. */
  const ref = (id: string) => {
    if (!structs.has(id) && !primitives.has(id)) return undefined;
    const name = `Z${capitalize(id)}`;
    refs.add(name);
    return name;
  };

  const unionPart = (where: string, part: string) => {
    const schema = ref(part) ?? INTRINSIC[part] ?? FORMAT[part]?.("");
    if (!schema) throw new Error(`${where}: union of unknown "${part}"`);
    return schema;
  };

  /** A named schema: a struct or primitive id, or a schema of `functions.json`. */
  const named = (where: string, id: string) => {
    const shape = ref(id);
    if (shape) return shape;
    if (!functions.has(id)) throw new Error(`${where}: "${id}" is no struct, primitive or schema of functions.json`);
    code.add(id);
    return id;
  };

  /** The one value, normalised and limited, before list, map and `refine` checks. */
  const oneExpr = (where: string, spec: Spec, normalize: string) => {
    if (spec.const !== undefined) return `z.literal(${JSON.stringify(spec.const)})`;
    const inline = inlineEnum(where, spec);
    if (inline) return `${inline}${normalize}${limitCalls(spec)}`;
    const typeSpec = typeof spec.typeSpec === "string" ? spec.typeSpec : "";
    const format = spec.type === undefined ? undefined : FORMAT[spec.type];
    if (format) {
      if (spec.protocol !== undefined && spec.type !== "url") throw new Error(`${where}: protocol on a non-url`);
      const message = spec.message && spec.pattern === undefined ? JSON.stringify(spec.message) : "";
      const formatExpr = format(
        spec.protocol === undefined
          ? message
          : `{ protocol: /${literalBody(spec.protocol)}/${message ? `, error: ${message}` : ""} }`
      );
      return normalize
        ? `z.string()${normalize}${limitCalls(spec)}.pipe(${formatExpr})`
        : `${formatExpr}${limitCalls(spec)}`;
    }
    if (spec.type === "union")
      return `z.union([${typeSpec
        .split("|")
        .map((part) => unionPart(where, part))
        .join(", ")}])`;
    const isNamed = spec.type !== undefined && NAMED.includes(spec.type);
    if (!isNamed && spec.type !== undefined && !INTRINSIC[spec.type])
      throw new Error(`${where}: unknown type "${spec.type}"`);
    if (isNamed && !typeSpec) throw new Error(`${where}: type "${spec.type}" needs a typeSpec`);
    if (spec.type === "primitive" && !primitives.has(typeSpec)) throw new Error(`${where}: no primitive "${typeSpec}"`);
    if (spec.type === "object" && !structs.has(typeSpec) && !functions.has(typeSpec))
      throw new Error(`${where}: no struct "${typeSpec}"`);
    let head = INTRINSIC[spec.type ?? "string"];
    if (spec.type === "enum") {
      head = `Z${capitalize(typeSpec)}`;
      enums.add(head);
    } else if (isNamed) head = named(where, typeSpec);
    return `${head}${normalize}${limitCalls(spec)}`;
  };

  /** The schema of `spec`: optional when it is a `field` neither required nor defaulted. */
  const specExpr = (where: string, spec: Spec, field: boolean) => {
    const steps = (spec.refine ?? "").split("|").filter(Boolean);
    const lead = steps.findIndex((step) => !NORMALIZERS.has(step));
    const normalizers = lead === -1 ? steps : steps.slice(0, lead);
    const rest = lead === -1 ? [] : steps.slice(lead);
    if (rest.some((step) => NORMALIZERS.has(step)))
      throw new Error(`${where}: "${spec.refine}": a normaliser after a check`);
    const one = oneExpr(where, spec, normalizers.map((normalizer) => `.${normalizer}()`).join(""));
    const many = spec.isMap
      ? `z.record(z.string(), ${one})`
      : spec.isMulti
        ? `z.array(${one})${spec.minItems === undefined ? "" : `.min(${spec.minItems})`}${spec.maxItems === undefined ? "" : `.max(${spec.maxItems})`}`
        : one;
    const refined = rest
      .map((step) => {
        const shape = ref(step);
        if (shape) return `.pipe(${shape})`;
        if (!functions.has(step))
          throw new Error(`${where}: refine step "${step}" is no struct, primitive or function`);
        code.add(step);
        return `.transform((value) => ${step}(value))`;
      })
      .join("");
    return [
      many,
      refined,
      spec.nullable ? ".nullable()" : "",
      field && spec.required !== true && spec.default === undefined ? ".optional()" : "",
      spec.fallback === undefined ? "" : `.catch(${JSON.stringify(spec.fallback)})`,
      spec.default === undefined ? "" : `.default(${JSON.stringify(spec.default)})`,
      describe(spec),
    ].join("");
  };

  return { specExpr, named, unionPart, enums, refs, code };
}

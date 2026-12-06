import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { readJsonFiles } from "arrmatura-host/files";
import { capitalize, isRecord, jsonSource } from "ultimus";
import { generateForms } from "./generateForms.ts";
import { docLines } from "./impl/docLines.ts";
import { literalBody } from "./impl/literalBody.ts";
import { writeGenerated } from "./impl/writeGenerated.ts";
import type { ItemsSource, Model, Spec, Struct } from "./types.ts";

/**
 * Generates the code of a project's model from `metaDir` into `outDir`, one module per source that exists:
 *
 * | Source | Module |
 * | --- | --- |
 * | `enums/` | `enums.ts` (`<NAME>_ENUM` rows, `ENUMS` by name) and `enums-types.ts` (`Z<Name>` / `T<Name>`) |
 * | `forms/` | `forms.ts` (`forms.<name>`, typed by `FormField` of `arrmatura-meta`) |
 * | `strings/` | `strings.ts` (one `export const <area>` per file) |
 * | `structs/`, `primitives.json`, `functions.json` | `structs.ts` (`Z<Name>` / `T<Name>`) |
 * | `apis/` | `api-<name>.ts` per API (`export const <NAME>`: each operation and its schemas) |
 * | all of the above | `index.ts`, the barrel: `export *` of each module |
 *
 * The Zod modules import `zod`, which the project provides. With `lang`, it writes that language's overlay of the translatable ones (enums, forms, strings) as
 * `<lang>.<module>.ts` instead.
 */
export function generateMeta({ metaDir, outDir, lang }: { metaDir: string; outDir: string; lang?: string }) {
  const source = (name: string) => posix.join(metaDir, name);
  const has = (name: string) => existsSync(source(name));
  const outFile = (name: string) => posix.join(outDir, lang ? `${lang}.${name}.ts` : `${name}.ts`);

  if (has("enums")) generateEnums({ sourceDir: source("enums"), outFile: outFile("enums"), lang });
  if (has("forms")) generateForms({ sourceDir: source("forms"), outFile: outFile("forms"), lang });
  if (has("strings")) generateStrings({ sourceDir: source("strings"), outFile: outFile("strings"), lang });
  if (lang) return;
  if (has("enums")) generateEnumsTypes({ sourceDir: source("enums"), outFile: outFile("enums-types") });
  if (has("structs"))
    generateStructs({
      sourceDir: source("structs"),
      primitivesFile: source("primitives.json"),
      functionsFile: source("functions.json"),
      outFile: outFile("structs"),
    });
  const apis = has("apis")
    ? generateApis({
        sourceDir: source("apis"),
        structsDir: source("structs"),
        primitivesFile: source("primitives.json"),
        functionsFile: source("functions.json"),
        outDir,
      })
    : [];
  const modules = [
    ...(has("enums") ? ["enums", "enums-types"] : []),
    ...["forms", "strings", "structs"].filter(has),
    ...apis,
  ];
  generateBarrel({ modules, metaDir, outFile: outFile("index") });
}

/** An object key, quoted unless it is an identifier. */
const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/**
 * Generates one module per API of `sourceDir`: `<name>.json` → `<name>.ts`, `export const <NAME> = { <id>: { …, input,
 * output }, … } as const`. An API is `{ $comment?, items }`, one item per operation: its `id`, its own keys written as
 * they are (a route, a hint), and the schemas of its `input` and `output`. A schema is a name (a struct, a primitive or
 * a schema of `functions.json`) or a spec without `id` (`{ type: "object", typeSpec: "item", isMulti: true }`). The
 * `$comment`s become doc comments. A name the model lacks throws. Returns
 * the names of the modules it wrote.
 *
 * @param sourceDir The folder of `.json` APIs, scanned flat.
 * @param structsDir, primitivesFile, functionsFile The model the schemas name (`readModel`).
 * @param outDir The folder of the modules; the struct module `structs.ts` and the enum module `enums-types.ts` sit there.
 */
function generateApis({
  sourceDir,
  structsDir,
  primitivesFile,
  functionsFile,
  outDir,
}: {
  sourceDir: string;
  structsDir: string;
  primitivesFile: string;
  functionsFile: string;
  outDir: string;
}) {
  const model = readModel({ structsDir, primitivesFile, functionsFile });
  const names: string[] = [];
  for (const [name, data] of readJsonFiles(sourceDir)) {
    names.push(`api-${name}`);
    const { $comment, items } = itemsSource(`${name}.json`, data);
    const { specExpr, named, enums, refs, code } = createSpecCompiler(model);
    const schema = (where: string, value: unknown) => {
      if (typeof value === "string") return named(where, value);
      if (isRecord(value)) return specExpr(where, { ...value, id: where } as Spec, false);
      throw new Error(`${where}: expected a schema name or a spec`);
    };
    const lines = items.flatMap(({ id, $comment: note, input, output, ...own }) => {
      if (typeof id !== "string") throw new Error(`${name}.json: every item needs a string "id"`);
      return [
        ...docLines(note, { indent: "  " }),
        `  ${key(id)}: {`,
        ...Object.entries(own).map(([field, value]) => `    ${key(field)}: ${JSON.stringify(value)},`),
        `    input: ${schema(`${name}.${id}.input`, input)},`,
        `    output: ${schema(`${name}.${id}.output`, output)},`,
        "  },",
      ];
    });
    const body = lines.join("\n");
    const imports = importLines({ functions: model.functions, code, zod: body.includes("z."), enums, refs });
    writeGenerated({
      kind: "apis",
      sources: [`${sourceDir}/${name}.json`],
      outFile: posix.join(outDir, `api-${name}.ts`),
      body: [imports, "", ...docLines($comment), `export const ${constName(name)} = {`, body, "} as const;"].join("\n"),
      count: items.length,
    });
  }
  return names;
}

/**
 * Generates the barrel `index.ts`: one `export * from "./<module>"` per module of this run, sorted and extensionless,
 * so a project imports its whole model from one path (`#generated`). A hand-written `index.ts` there is kept: the run
 * skips the barrel and warns.
 *
 * @param modules The names of the modules written beside it: `enums`, `structs`, an API's `contract`.
 */
function generateBarrel({ modules, metaDir, outFile }: { modules: string[]; metaDir: string; outFile: string }) {
  if (existsSync(outFile) && !readFileSync(outFile, "utf8").startsWith("// GENERATED")) {
    console.warn(`⚠️ Generate barrel: ${outFile} is hand-written, kept as is`);
    return;
  }
  writeGenerated({
    kind: "barrel",
    sources: [metaDir],
    outFile,
    body: [...modules]
      .sort()
      .map((name) => `export * from "./${name}";`)
      .join("\n"),
    count: modules.length,
  });
}

const enumRowSource = (name: string, data: unknown) => {
  const source = itemsSource(`${name}.json`, data);
  return [
    ...docLines(source.$comment, { line: true }),
    `export const ${constName(name)}_ENUM = ${jsonSource(source.items as never)} as const;`,
  ].join("\n");
};

/**
 * Generates an enums module: one `export const <NAME>_ENUM = [...] as const` per `<name>.json` in
 * `sourceDir` (`brainLayers` → `BRAIN_LAYERS_ENUM`), then `ENUMS`, every one by its name (`R.enums`). The
 * `as const` is the point — a `.json` import types its values as plain `string`, while the generated literal keeps
 * every id a literal type, so a `z.enum` built from it stays exact.
 * `$`-keys are notes, not data — see `jsonSource`.
 *
 * @param sourceDir The folder of `.json` vocabularies (`{ items }`), scanned flat.
 * @param outFile Destination module.
 * @param lang The language whose overlay to write (`readJsonFiles`), else the base.
 */
function generateEnums({ sourceDir, outFile, lang }: { sourceDir: string; outFile: string; lang?: string }) {
  const vocabularies = readJsonFiles(sourceDir, lang);
  const all = vocabularies.map(([name]) => `  ${name}: ${constName(name)}_ENUM,`);
  const map = ["/** Every vocabulary by its name: `R.enums`. */", "export const ENUMS = {", ...all, "} as const;"];
  const body = [...vocabularies.map(([name, data]) => enumRowSource(name, data)), map.join("\n")].join("\n\n");
  writeGenerated({ kind: "enums", sources: [`${sourceDir}/*.json`], outFile, lang, body, count: vocabularies.length });
}

const enumTypeSource = (name: string, data: unknown) => {
  const source = itemsSource(`${name}.json`, data);
  const ids = source.items.map(({ id }) => {
    if (typeof id !== "string") throw new Error(`${name}.json: every item needs a string "id"`);
    return JSON.stringify(id);
  });
  const Name = capitalize(name);
  return [
    ...docLines(source.$comment),
    `export const Z${Name} = z.enum([${ids.join(", ")}]);`,
    "",
    `export type T${Name} = z.infer<typeof Z${Name}>;`,
  ].join("\n");
};

/**
 * Generates a Zod module: per `<name>.json` in `sourceDir`, `export const Z<Name> = z.enum([...ids])` and its
 * `export type T<Name>`, the ids as literals so the type stays exact. The vocabulary's `$comment` is the doc
 * comment. The importing project provides `zod`.
 *
 * @param sourceDir The folder of `.json` vocabularies (`{ items }`), scanned flat.
 * @param outFile Destination module.
 */
function generateEnumsTypes({ sourceDir, outFile }: { sourceDir: string; outFile: string }) {
  const sources = readJsonFiles(sourceDir);
  const body = `import { z } from "zod";

${sources.map(([name, data]) => enumTypeSource(name, data)).join("\n\n")}`;
  writeGenerated({ kind: "enums-types", sources: [`${sourceDir}/*.json`], outFile, body, count: sources.length });
}

/**
 * Generates a strings module: one `export const <name> = { … }` per `<name>.json` in `sourceDir`,
 * each a UI-strings area (an object of texts, nested groups allowed). A `.json` holds literal text
 * only, so a value computed elsewhere is written into it as text. `$`-keys are notes, not data — see
 * `jsonSource`.
 *
 * @param sourceDir The folder of `.json` string areas, scanned flat.
 * @param outFile Destination module.
 * @param lang The language whose overlay to write (`readJsonFiles`), else the base.
 */
function generateStrings({ sourceDir, outFile, lang }: { sourceDir: string; outFile: string; lang?: string }) {
  const areas = readJsonFiles(sourceDir, lang);
  for (const [name, area] of areas) {
    if (!isRecord(area)) throw new Error(`${name}.json: expected an object`);
  }
  const body = areas.map(([name, area]) => `export const ${name} = ${jsonSource(area as never)};`).join("\n\n");
  writeGenerated({ kind: "strings", sources: [`${sourceDir}/*.json`], outFile, lang, body, count: areas.length });
}

const NAMED = ["primitive", "object", "enum"];

const NORMALIZERS = new Set(["trim", "toLowerCase", "toUpperCase"]);

const typed = (exported: string) => ["", `export type T${exported.slice(1)} = z.infer<typeof ${exported}>;`];

/** The ids a spec names: its type, its union members, its `refine` checks. */
const namesOf = (spec: Spec) => [
  ...(spec.type && NAMED.includes(spec.type) && spec.typeSpec ? [spec.typeSpec] : []),
  ...(spec.type === "union" ? (spec.typeSpec ?? "").split("|") : []),
  ...(spec.refine ?? "").split("|").filter((step) => step && !NORMALIZERS.has(step)),
];

/**
 * Generates a Zod module from `.meta`: per custom primitive of `primitivesFile` and per data-shape struct of
 * `sourceDir`, `export const Z<Name>` and its `T<Name>`, ordered so every schema follows the ones it names. A struct is
 * `z.object({…})` (`z.looseObject`/`z.strictObject` when `loose`/`strict`), or `Z<Parent>.pick({…}).partial().extend({…})`
 * when it `extends`; then `.catchall(…)` when it has a `catchall`, and `.meta({ title, description })` when a `title`. A struct whose fields carry `Forma` display keys is a form: it throws, naming `.meta/forms`. `enum` specs import
 * `Z<TypeSpec>` from the enum module beside it (`arrmatura-meta`), `refine` functions and code schemas from their module. The importing
 * project provides `zod` and those modules. A malformed file throws, naming it. The full spec: `Spec` of `types.ts`.
 *
 * @param sourceDir The folder of `.json` structs (`{ fields }`), scanned flat.
 * @param primitivesFile The `{ items: Spec[] }` file of custom primitives; none when it does not exist.
 * @param functionsFile The `{ items: [{ id, from }] }` file of the code a spec may name; none when it does not exist.
 * @param outFile Destination module; an enum module `enums-types.ts` sits beside it.
 */
function generateStructs({
  sourceDir,
  primitivesFile,
  functionsFile,
  outFile,
}: {
  sourceDir: string;
  primitivesFile: string;
  functionsFile: string;
  outFile: string;
}) {
  const model = readModel({ structsDir: sourceDir, primitivesFile, functionsFile });
  const { primitives, structs, functions } = model;
  const { specExpr, unionPart, enums, code } = createSpecCompiler(model);

  const primitiveLines = (primitive: Spec) => [
    ...docLines(primitive.$comment),
    `export const Z${capitalize(primitive.id)} = ${specExpr(`primitive ${primitive.id}`, primitive, false)};`,
    ...typed(`Z${capitalize(primitive.id)}`),
  ];

  const structLines = (name: string, struct: Struct) => {
    if (struct.extends && !structs.has(struct.extends))
      throw new Error(`${name}: extends no struct "${struct.extends}"`);
    const mode = struct.loose ? "looseObject" : struct.strict ? "strictObject" : "object";
    const pick = struct.pick ? `.pick({ ${struct.pick.map((key) => `${key}: true`).join(", ")} })` : "";
    const parent = struct.extends ? `Z${capitalize(struct.extends)}${pick}${struct.partial ? ".partial()" : ""}` : "";
    const head = struct.extends ? `${parent}.extend` : `z.${mode}`;
    const body = struct.fields
      .filter((field) => !field.$off)
      .flatMap((field) => [
        ...docLines(field.$comment, { indent: "  " }),
        `  ${field.id}: ${specExpr(`${name}.${field.id}`, field, true)},`,
      ]);
    const tail = [
      struct.extends && struct.loose ? ".loose()" : struct.extends && struct.strict ? ".strict()" : "",
      struct.catchall ? `.catchall(${unionPart(`${name}.catchall`, struct.catchall)})` : "",
      struct.title ? `.meta(${JSON.stringify({ title: struct.title, description: struct.description })})` : "",
    ].join("");
    const open = body.length
      ? [`export const Z${capitalize(name)} = ${head}({`, ...body, `})${tail};`]
      : [`export const Z${capitalize(name)} = ${head}({})${tail};`];
    return [...docLines(struct.description), ...open, ...typed(`Z${capitalize(name)}`)];
  };

  const blocks: string[][] = [];
  const state = new Map<string, "visiting" | "done">();
  const visit = (name: string) => {
    if (state.get(name) === "done") return;
    if (state.get(name) === "visiting") throw new Error(`${name}: a cycle`);
    state.set(name, "visiting");
    const primitive = primitives.get(name);
    const struct = structs.get(name);
    const deps = primitive
      ? namesOf(primitive)
      : [struct?.extends, struct?.catchall, ...(struct?.fields ?? []).flatMap(namesOf)];
    for (const dep of deps) if (dep && (primitives.has(dep) || structs.has(dep))) visit(dep);
    state.set(name, "done");
    if (primitive) blocks.push(primitiveLines(primitive));
    else if (struct) blocks.push(structLines(name, struct));
  };
  for (const name of primitives.keys()) visit(name);
  for (const name of [...structs.keys()].sort()) visit(name);

  writeGenerated({
    kind: "structs",
    sources: [`${sourceDir}/*.json`, primitivesFile, functionsFile],
    outFile,
    body: `${importLines({ functions, code, zod: true, enums })}\n\n${blocks.map((lines) => lines.join("\n")).join("\n\n")}`,
    count: `${primitives.size} + ${structs.size}`,
  });
}

/** A `.meta` name as a constant's name: `contract` → `CONTRACT`, `brainLayers` → `BRAIN_LAYERS`. */
function constName(name: string) {
  return name.replace(/([a-z\d])([A-Z])/g, "$1_$2").toUpperCase();
}

/**
 * The import lines of a generated Zod module, sorted: the `code` ids from their modules (`functions`), `zod` when
 * the module uses it, then `enums` from the enum module `./enums-types` and `refs` from the struct module `./structs`.
 * The local ones are extensionless, so a project needs no `allowImportingTsExtensions`.
 */
function importLines({
  functions,
  code,
  zod,
  enums,
  refs = new Set(),
}: {
  functions: Map<string, string>;
  code: Set<string>;
  zod: boolean;
  enums: Set<string>;
  refs?: Set<string>;
}) {
  const fromCode = Object.entries(Object.groupBy([...code].sort(), (id) => functions.get(id) ?? "")).map(
    ([from, ids]) => `import { ${(ids ?? []).join(", ")} } from "${from}";`
  );
  const local = (names: Set<string>, from: string) =>
    names.size ? [`import { ${[...names].sort().join(", ")} } from "${from}";`] : [];
  return [
    ...[...fromCode, ...(zod ? [`import { z } from "zod";`] : [])].sort(),
    ...local(enums, "./enums-types"),
    ...local(refs, "./structs"),
  ].join("\n");
}

/** The keys only a `Forma` form shows: a struct with any of them is a form, which belongs in `.meta/forms`. */
const DISPLAY_KEYS = ["name", "tab", "group", "width", "hidden", "disabled", "placeholder", "visible"];

/** A form's field (display keys, or a `required` predicate) cannot be a data shape's. */
const isShape = ({ fields }: Struct) =>
  fields.every(
    (field) => !DISPLAY_KEYS.some((key) => key in field) && ["undefined", "boolean"].includes(typeof field.required)
  );

/** The `{ items }` of `file`, each with a string at every key of `keys`; none when the file does not exist. */
const readItems = <T>(file: string, keys: string[]): T[] => {
  if (!existsSync(file)) return [];
  const text = readFileSync(posix.resolve(file), "utf8");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${file}: ${message}`, { cause: error });
  }
  const { items } = itemsSource(file, data);
  for (const item of items)
    if (keys.some((key) => typeof item[key] !== "string"))
      throw new Error(`${file}: every item needs ${keys.map((key) => `a string "${key}"`).join(" and ")}`);
  return items as T[];
};

/** `data` of `<name>.json` narrowed to a struct: its `fields`, each with a string `id`. */
const structOf = (name: string, data: unknown): Struct => {
  if (!isRecord(data) || !Array.isArray(data.fields) || !data.fields.every(isRecord))
    throw new Error(`${name}.json: expected { "fields": [...] }`);
  if (data.fields.some((field) => typeof field.id !== "string"))
    throw new Error(`${name}.json: every field needs a string "id"`);
  return data as Struct;
};

/**
 * The model the Zod modules are generated from: the custom primitives of `primitivesFile`, the structs of `structsDir`
 * and the code of `functionsFile`; a missing source is empty. A malformed file throws, naming it; so do a form among
 * the structs and an id that is both a struct and a primitive.
 */
function readModel({
  structsDir,
  primitivesFile,
  functionsFile,
}: {
  structsDir: string;
  primitivesFile: string;
  functionsFile: string;
}): Model {
  const primitives = new Map(readItems<Spec>(primitivesFile, ["id"]).map((primitive) => [primitive.id, primitive]));
  const functions = new Map(
    readItems<{ id: string; from: string }>(functionsFile, ["id", "from"]).map((fn) => [fn.id, fn.from])
  );
  const sources = existsSync(structsDir) ? readJsonFiles(structsDir) : [];
  const structs = new Map(sources.map(([name, data]) => [name, structOf(name, data)] as const));
  for (const [name, struct] of structs)
    if (!isShape(struct))
      throw new Error(`${name}.json: a form (Forma display keys or a non-boolean required): move it to .meta/forms`);
  for (const name of structs.keys())
    if (primitives.has(name)) throw new Error(`${name}: both a struct and a primitive`);
  return { primitives, structs, functions };
}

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

/**
 * Compiles specs of `model` to Zod source. It collects what the source names, for the module's imports: `enums`
 * (`Z<Name>` of the enum module), `refs` (`Z<Name>` of a struct or primitive) and `code` (ids of `functions.json`).
 * A spec that names nothing known throws, naming `where`.
 */
function createSpecCompiler({ primitives, structs, functions }: Model) {
  const enums = new Set<string>();
  const refs = new Set<string>();
  const code = new Set<string>();

  /** `Z<Id>` of a struct or primitive. */
  const ref = (id: string) => {
    const name = `Z${capitalize(id)}`;
    refs.add(name);
    return name;
  };

  const unionPart = (where: string, part: string) => {
    if (structs.has(part) || primitives.has(part)) return ref(part);
    const intrinsic = INTRINSIC[part] ?? FORMAT[part]?.("");
    if (!intrinsic) throw new Error(`${where}: union of unknown "${part}"`);
    return intrinsic;
  };

  /** A named schema: a struct or primitive id, or a schema of `functions.json`. */
  const named = (where: string, id: string) => {
    if (structs.has(id) || primitives.has(id)) return ref(id);
    if (!functions.has(id)) throw new Error(`${where}: "${id}" is no struct, primitive or schema of functions.json`);
    code.add(id);
    return id;
  };

  /** The one value, normalised and limited, before list, map and `refine` checks. */
  const oneExpr = (where: string, spec: Spec, normalize: string) => {
    if (spec.const !== undefined) return `z.literal(${JSON.stringify(spec.const)})`;
    const typeSpec = spec.typeSpec ?? "";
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
        if (structs.has(step) || primitives.has(step)) return `.pipe(${ref(step)})`;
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

/** `data` read from `file` narrowed to `{ $comment?, items: [{…}, …] }`; anything else throws, naming the file. */
function itemsSource(file: string, data: unknown): ItemsSource {
  if (!isRecord(data) || !Array.isArray(data.items) || !data.items.every(isRecord))
    throw new Error(`${file}: expected { "items": [...] }`);
  return { $comment: typeof data.$comment === "string" ? data.$comment : undefined, items: data.items };
}

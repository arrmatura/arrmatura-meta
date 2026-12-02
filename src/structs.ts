import { capitalize } from "ultimus";
import { createSpecCompiler } from "./impl/createSpecCompiler.ts";
import { docLines } from "./impl/docLines.ts";
import { importLines } from "./impl/importLines.ts";
import { readModel } from "./impl/readModel.ts";
import { writeGenerated } from "./impl/writeGenerated.ts";
import type { Spec, Struct } from "./types.ts";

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
export function generateStructs({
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

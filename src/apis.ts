import { posix } from "node:path";
import { readJsonFiles } from "arrmatura-host/files";
import { isRecord } from "ultimus";
import { constName } from "./impl/constName.ts";
import { createSpecCompiler } from "./impl/createSpecCompiler.ts";
import { docLines } from "./impl/docLines.ts";
import { importLines } from "./impl/importLines.ts";
import { itemsSource } from "./impl/itemsSource.ts";
import { readModel } from "./impl/readModel.ts";
import { writeGenerated } from "./impl/writeGenerated.ts";
import type { Spec } from "./types.ts";

/** The modules the generator writes itself: no API takes their names. */
const TAKEN = new Set(["enums", "enums-types", "forms", "strings", "structs", "index"]);

/** An object key, quoted unless it is an identifier. */
const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/**
 * Generates one module per API of `sourceDir`: `<name>.json` → `<name>.ts`, `export const <NAME> = { <id>: { …, input,
 * output }, … } as const`. An API is `{ $comment?, items }`, one item per operation: its `id`, its own keys written as
 * they are (a route, a hint), and the schemas of its `input` and `output`. A schema is a name (a struct, a primitive or
 * a schema of `functions.json`) or a spec without `id` (`{ type: "object", typeSpec: "item", isMulti: true }`). The
 * `$comment`s become doc comments. A name the model lacks, or an API named after a generated module, throws. Returns
 * the names of the modules it wrote.
 *
 * @param sourceDir The folder of `.json` APIs, scanned flat.
 * @param structsDir, primitivesFile, functionsFile The model the schemas name (`readModel`).
 * @param outDir The folder of the modules; the struct module `structs.ts` and the enum module `enums-types.ts` sit there.
 */
export function generateApis({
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
    names.push(name);
    if (TAKEN.has(name)) throw new Error(`${name}.json: an API takes the name of a generated module`);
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
      outFile: posix.join(outDir, `${name}.ts`),
      body: [imports, "", ...docLines($comment), `export const ${constName(name)} = {`, body, "} as const;"].join("\n"),
      count: items.length,
    });
  }
  return names;
}

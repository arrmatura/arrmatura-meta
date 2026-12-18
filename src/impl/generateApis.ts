import { existsSync } from "node:fs";
import { posix } from "node:path";
import { readJsonFiles } from "arrmatura-host/files";
import { capitalize, isRecord } from "ultimus";
import type { Spec } from "../types.ts";
import { constName } from "./constName.ts";
import { createSpecCompiler } from "./createSpecCompiler.ts";
import { docLines } from "./docLines.ts";
import { graphqlSdl } from "./graphqlSdl.ts";
import { importLines } from "./importLines.ts";
import { itemsSource } from "./itemsSource.ts";
import { readModel } from "./readModel.ts";
import { writeGenerated } from "./writeGenerated.ts";

/** An object key, quoted unless it is an identifier. */
const key = (name: string) => (/^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name));

/** `text` as the body of a template literal: its backslashes, backticks and `${` escaped. */
const templateText = (text: string) => text.replace(/[\\`]|\$\{/g, (match) => `\\${match}`);

/** The names of the `{name}` and `{+name}` segments of a route. */
const pathParams = (path: unknown) =>
  typeof path === "string" ? [...path.matchAll(/\{\+?(\w+)\}/g)].map(([, param]) => param ?? "") : [];

/** `data.params` of `file` narrowed to specs, each with a string `id`; none when it has no `params`. */
const paramsOf = (file: string, data: unknown): Spec[] | undefined => {
  if (!isRecord(data) || data.params === undefined) return undefined;
  const { params } = data;
  if (!Array.isArray(params) || !params.every((param) => isRecord(param) && typeof param.id === "string"))
    throw new Error(`${file}: expected "params": [{ "id": … }, …]`);
  return params as Spec[];
};

/**
 * Generates one module per API of `sourceDir`: `<name>.json` → `<name>.ts`, `export const <NAME> = { <id>: { …, input,
 * output }, … } as const`. An API is `{ $comment?, items }`, one item per operation: its `id`, its own keys written as
 * they are (a route, a hint), and the schemas of its `input` and `output`. A schema is a name (a struct, a primitive or
 * a schema of `functions.json`) or a spec without `id` (`{ type: "object", typeSpec: "item", isMulti: true }`). The
 * `$comment`s become doc comments. A name the model lacks throws.
 *
 * Each module also types its operations: `T<Name>Operation`, their names, and `<Name>Operations`, one handler per
 * operation, its parsed input in and its reply out. An API's `params` (specs, each with `id`) are the `{name}`
 * segments its routes share: `Z<Name>Params` (a `z.object` of them) and `T<Name>Params`; a route segment it lacks
 * throws. An API with `"graphql": true` also gets `api-<name>-sdl.ts`: `<NAME>_SDL`, the GraphQL schema of its
 * operations (`graphqlSdl`).
 * Returns the names of the modules it wrote.
 *
 * @param sourceDir The folder of `.json` APIs, scanned flat.
 * @param structsDir, primitivesFile, functionsFile The model the schemas name (`readModel`).
 * @param enumsDir The `.meta/enums` folder, whose values the GraphQL enums take; none when it does not exist.
 * @param outDir The folder of the modules; the struct module `structs.ts` and the enum module `enums-types.ts` sit there.
 */
export function generateApis({
  sourceDir,
  structsDir,
  primitivesFile,
  functionsFile,
  enumsDir,
  outDir,
}: {
  sourceDir: string;
  structsDir: string;
  primitivesFile: string;
  functionsFile: string;
  enumsDir: string;
  outDir: string;
}) {
  const model = readModel({ structsDir, primitivesFile, functionsFile });
  const enumValues = new Map(
    (existsSync(enumsDir) ? readJsonFiles(enumsDir) : []).map(([name, data]) => [
      name,
      itemsSource(`${name}.json`, data).items.map(({ id }) => String(id)),
    ])
  );
  const names: string[] = [];
  for (const [name, data] of readJsonFiles(sourceDir)) {
    names.push(`api-${name}`);
    const { $comment, items } = itemsSource(`${name}.json`, data);
    const params = paramsOf(`${name}.json`, data);
    const { specExpr, named, enums, refs, code } = createSpecCompiler(model);
    const schema = (where: string, value: unknown) => {
      if (typeof value === "string") return named(where, value);
      if (isRecord(value)) return specExpr(where, { ...value, id: where } as Spec, false);
      throw new Error(`${where}: expected a schema name or a spec`);
    };
    const lines = items.flatMap(({ id, $comment: note, input, output, ...own }) => {
      if (typeof id !== "string") throw new Error(`${name}.json: every item needs a string "id"`);
      const missing = pathParams(own.path).find((param) => params && !params.some((spec) => spec.id === param));
      if (missing) throw new Error(`${name}.json: ${id}: path param "${missing}" is not in "params"`);
      return [
        ...docLines(note, { indent: "  " }),
        `  ${key(id)}: {`,
        ...Object.entries(own).map(([field, value]) => `    ${key(field)}: ${JSON.stringify(value)},`),
        `    input: ${schema(`${name}.${id}.input`, input)},`,
        `    output: ${schema(`${name}.${id}.output`, output)},`,
        "  },",
      ];
    });
    const NAME = constName(name);
    const Name = capitalize(name);
    const typeLines = [
      "",
      `/** The name of an operation of \`${NAME}\`. */`,
      `export type T${Name}Operation = keyof typeof ${NAME};`,
      "",
      `/** The operations of \`${NAME}\`: each its parsed input in, its reply out. */`,
      `export type ${Name}Operations = {`,
      `  [K in T${Name}Operation]: (`,
      `    input: z.output<(typeof ${NAME})[K]["input"]>`,
      `  ) => Promise<z.input<(typeof ${NAME})[K]["output"]>>;`,
      "};",
      ...(params
        ? [
            "",
            `/** The \`{name}\` segments the routes of \`${NAME}\` share. */`,
            `export const Z${Name}Params = z.object({`,
            ...params.map((spec) => `  ${key(spec.id)}: ${specExpr(`${name}.params.${spec.id}`, spec, true)},`),
            "});",
            "",
            `export type T${Name}Params = z.infer<typeof Z${Name}Params>;`,
          ]
        : []),
    ];
    const body = lines.join("\n");
    const imports = importLines({ functions: model.functions, code, zod: true, enums, refs });
    writeGenerated({
      kind: "apis",
      sources: [`${sourceDir}/${name}.json`],
      outFile: posix.join(outDir, `api-${name}.ts`),
      body: [imports, "", ...docLines($comment), `export const ${NAME} = {`, body, "} as const;", ...typeLines].join(
        "\n"
      ),
      count: items.length,
    });
    if (isRecord(data) && data.graphql === true) {
      names.push(`api-${name}-sdl`);
      writeGenerated({
        kind: "graphql",
        sources: [`${sourceDir}/${name}.json`],
        outFile: posix.join(outDir, `api-${name}-sdl.ts`),
        body: [
          `/** The GraphQL schema of \`${NAME}\` (\`api-${name}.ts\`). */`,
          `export const ${NAME}_SDL = \`${templateText(graphqlSdl(model, enumValues, items))}\n\`;`,
        ].join("\n"),
        count: items.length,
      });
    }
  }
  return names;
}

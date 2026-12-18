import { existsSync } from "node:fs";
import { posix } from "node:path";
import { generateApis } from "./impl/generateApis.ts";
import { generateBarrel } from "./impl/generateBarrel.ts";
import { generateEnums } from "./impl/generateEnums.ts";
import { generateEnumsTypes } from "./impl/generateEnumsTypes.ts";
import { generateForms } from "./impl/generateForms.ts";
import { generateStrings } from "./impl/generateStrings.ts";
import { generateStructs } from "./impl/generateStructs.ts";

/**
 * Generates the code of a project's model from `metaDir` into `outDir`, one module per source that exists:
 *
 * | Source | Module |
 * | --- | --- |
 * | `enums/` | `enums.ts` (`<NAME>_ENUM` rows, `ENUMS` by name) and `enums-types.ts` (`Z<Name>` / `T<Name>`) |
 * | `forms/` | `forms.ts` (`forms.<name>`, typed by `FormField` of `arrmatura-meta`) |
 * | `strings/` | `strings.ts` (one `export const <area>` per file) |
 * | `structs/`, `primitives.json`, `functions.json` | `structs.ts` (`Z<Name>` / `T<Name>`) |
 * | `apis/` | `api-<name>.ts` per API (`export const <NAME>`: each operation and its schemas; with `"graphql": true`, `api-<name>-sdl.ts` (`<NAME>_SDL`, its GraphQL schema)) |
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
        enumsDir: source("enums"),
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

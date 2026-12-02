import { readJsonFiles } from "arrmatura-host/files";
import { jsonSource } from "ultimus";
import { constName } from "./impl/constName.ts";
import { docLines } from "./impl/docLines.ts";
import { itemsSource } from "./impl/itemsSource.ts";
import { writeGenerated } from "./impl/writeGenerated.ts";

const enumSource = (name: string, data: unknown) => {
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
export function generateEnums({ sourceDir, outFile, lang }: { sourceDir: string; outFile: string; lang?: string }) {
  const vocabularies = readJsonFiles(sourceDir, lang);
  const all = vocabularies.map(([name]) => `  ${name}: ${constName(name)}_ENUM,`);
  const map = ["/** Every vocabulary by its name: `R.enums`. */", "export const ENUMS = {", ...all, "} as const;"];
  const body = [...vocabularies.map(([name, data]) => enumSource(name, data)), map.join("\n")].join("\n\n");
  writeGenerated({ kind: "enums", sources: [`${sourceDir}/*.json`], outFile, lang, body, count: vocabularies.length });
}

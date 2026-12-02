import { existsSync, readFileSync } from "node:fs";
import { writeGenerated } from "./impl/writeGenerated.ts";

/**
 * Generates the barrel `index.ts`: one `export * from "./<module>"` per module of this run, sorted and extensionless,
 * so a project imports its whole model from one path (`#generated`). A hand-written `index.ts` there is kept: the run
 * skips the barrel and warns.
 *
 * @param modules The names of the modules written beside it: `enums`, `structs`, an API's `contract`.
 */
export function generateBarrel({ modules, metaDir, outFile }: { modules: string[]; metaDir: string; outFile: string }) {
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

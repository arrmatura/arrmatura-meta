#!/usr/bin/env bun

import { parseArgs } from "node:util";
import { generateFromJsonFiles } from "arrmatura-host/files";
import { generateMeta } from "../src/generateMeta.ts";

// `arrmatura-meta [outDir] [--meta=<dir>] [--overlay=<lang>] [--watch]`:
//   arrmatura-meta
//   arrmatura-meta shared/meta
//   arrmatura-meta src --meta=../../.meta
//   arrmatura-meta resources/i18n --overlay=nl
// `outDir` defaults to `generated`; `--meta` is the model folder (default `.meta`); `--overlay=<lang>` writes that
// language's overlay; `--watch` regenerates on every `.json` change under the model folder, and a broken file is
// reported while the watch goes on. See `src/generateMeta.ts`.
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    meta: { type: "string", default: ".meta" },
    overlay: { type: "string" },
    watch: { type: "boolean" },
  },
});
const [outDir = "generated"] = positionals;

const metaDir = values.meta;
const lang = values.overlay || undefined;

generateFromJsonFiles(metaDir, () => generateMeta({ metaDir, outDir, lang }));

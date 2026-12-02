import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";
import { readJsonFiles } from "arrmatura-host/files";
import { isRecord } from "ultimus";
import type { Model, Spec, Struct } from "../types.ts";
import { itemsSource } from "./itemsSource.ts";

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
export function readModel({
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

import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateStructs } from "../impl/generateStructs.ts";

let root = "";
const put = (path: string, data: unknown) => {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const read = (path: string) => readFileSync(join(root, path), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generateStructs-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const run = () =>
  generateStructs({
    sourceDir: join(root, "structs"),
    primitivesFile: join(root, "primitives.json"),
    functionsFile: join(root, "functions.json"),
    outFile: join(root, "out/structs.ts"),
  });

it("writes a struct and its type, a primitive first when the struct names it", () => {
  put("primitives.json", { items: [{ id: "code", min: 2 }] });
  put("structs/item.json", {
    description: "An item.",
    fields: [
      { id: "code", type: "primitive", typeSpec: "code", required: true },
      { id: "tags", isMulti: true },
    ],
  });
  run();
  const text = read("out/structs.ts");
  expect(text).toContain('import { z } from "zod";');
  expect(text.indexOf("export const ZCode = z.string().min(2);")).toBeGreaterThan(-1);
  expect(text.indexOf("ZCode =")).toBeLessThan(text.indexOf("ZItem ="));
  expect(text).toContain("/**\n * An item.\n */\nexport const ZItem = z.object({");
  expect(text).toContain("code: ZCode,");
  expect(text).toContain("tags: z.array(z.string()).optional(),");
  expect(text).toContain("export type TItem = z.infer<typeof ZItem>;");
});

it("extends a parent with pick and partial", () => {
  put("structs/base.json", { fields: [{ id: "a" }, { id: "b" }] });
  put("structs/child.json", { extends: "base", pick: ["a"], partial: true, fields: [{ id: "c", type: "int" }] });
  run();
  expect(read("out/structs.ts")).toContain("export const ZChild = ZBase.pick({ a: true }).partial().extend({");
});

it("refuses a cycle and an unknown parent", () => {
  put("structs/a.json", { extends: "b", fields: [] });
  put("structs/b.json", { extends: "a", fields: [] });
  expect(run).toThrow("a cycle");
  rmSync(join(root, "structs/b.json"));
  expect(run).toThrow('a: extends no struct "b"');
});

it("pipes a refine step that names a primitive, and writes a fieldless struct", () => {
  put("primitives.json", { items: [{ id: "code", min: 2 }] });
  put("structs/item.json", { fields: [{ id: "ref", refine: "trim|code" }] });
  put("structs/empty.json", { fields: [] });
  run();
  const text = read("out/structs.ts");
  expect(text).toContain("ref: z.string().trim().pipe(ZCode).optional(),");
  expect(text).toContain("export const ZEmpty = z.object({});");
});

it("names a model file that is not JSON, with the parser's message", () => {
  put("primitives.json", "{");
  expect(run).toThrow(`${join(root, "primitives.json")}: JSON Parse error`);
});

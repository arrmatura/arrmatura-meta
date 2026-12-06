import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateEnumsTypes } from "../impl/generateEnumsTypes.ts";

let root = "";
const put = (path: string, data: unknown) => {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const read = (path: string) => readFileSync(join(root, path), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generateEnumsTypes-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it("writes a Zod enum and its type per vocabulary", () => {
  put("in/gender.json", { $comment: "Genders.", items: [{ id: "male" }, { id: "female" }] });
  generateEnumsTypes({ sourceDir: join(root, "in"), outFile: join(root, "out/enums-types.ts") });
  const text = read("out/enums-types.ts");
  expect(text).toContain('import { z } from "zod";');
  expect(text).toContain('/**\n * Genders.\n */\nexport const ZGender = z.enum(["male", "female"]);');
  expect(text).toContain("export type TGender = z.infer<typeof ZGender>;");
});

it("names an item without a string id", () => {
  put("in/gender.json", { items: [{ name: "male" }] });
  expect(() => generateEnumsTypes({ sourceDir: join(root, "in"), outFile: join(root, "out/e.ts") })).toThrow(
    'gender.json: every item needs a string "id"'
  );
});

import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateStrings } from "../impl/generateStrings.ts";

let root = "";
const put = (path: string, data: unknown) => {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const read = (path: string) => readFileSync(join(root, path), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generateStrings-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it("writes one exported object per strings area", () => {
  put("in/app.json", { title: "Alex", nested: { ok: "OK" } });
  generateStrings({ sourceDir: join(root, "in"), outFile: join(root, "out/strings.ts") });
  const text = read("out/strings.ts");
  expect(text).toContain("export const app = {");
  expect(text).toContain('"title": "Alex"');
  expect(text).toContain('"ok": "OK"');
});

it("writes a language's overlay only", () => {
  put("in/app.json", { title: "Alex", "title:nl": "Alex NL" });
  generateStrings({ sourceDir: join(root, "in"), outFile: join(root, "out/nl.strings.ts"), lang: "nl" });
  expect(read("out/nl.strings.ts")).toContain("Alex NL");
});

it("refuses an area that is not an object", () => {
  put("in/app.json", ["a"]);
  expect(() => generateStrings({ sourceDir: join(root, "in"), outFile: join(root, "out/s.ts") })).toThrow(
    "app.json: expected an object"
  );
});

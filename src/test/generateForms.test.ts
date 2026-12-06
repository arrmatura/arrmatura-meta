import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateForms } from "../impl/generateForms.ts";

let root = "";
const put = (path: string, data: unknown) => {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const read = (path: string) => readFileSync(join(root, path), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generateForms-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it("writes forms typed by FormField, with notes as comments", () => {
  put("in/contacts.json", {
    description: "Contacts.",
    fields: [
      { id: "name", name: "Name", $comment: "First." },
      { id: "old", name: "Old", $off: true },
    ],
  });
  generateForms({ sourceDir: join(root, "in"), outFile: join(root, "out/forms.ts") });
  const text = read("out/forms.ts");
  expect(text).toContain('import type { FormField } from "arrmatura-meta";');
  expect(text).toContain('  // First.\n    { id: "name", name: "Name" },');
  expect(text).toContain('// { id: "old", name: "Old" },');
  expect(text).toContain("} satisfies Record<string, FormField[]>;");
});

it("puts the fields of the extended form first, the picked ones, none required when partial", () => {
  put("in/base.json", { fields: [{ id: "a", required: true }, { id: "b" }] });
  put("in/child.json", { extends: "base", pick: ["a"], partial: true, fields: [{ id: "c" }] });
  generateForms({ sourceDir: join(root, "in"), outFile: join(root, "out/forms.ts") });
  const text = read("out/forms.ts");
  const child = text.slice(text.indexOf("child: ["));
  expect(child).toContain('{ id: "a" },');
  expect(child).not.toContain("required");
  expect(child).not.toContain('{ id: "b" }');
  expect(child.indexOf('{ id: "a" }')).toBeLessThan(child.indexOf('{ id: "c" }'));
});

it("refuses an extends cycle", () => {
  put("in/a.json", { extends: "b", fields: [] });
  put("in/b.json", { extends: "a", fields: [] });
  expect(() => generateForms({ sourceDir: join(root, "in"), outFile: join(root, "out/forms.ts") })).toThrow(
    "an extends cycle"
  );
});

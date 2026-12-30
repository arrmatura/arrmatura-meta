import { expect, it } from "bun:test";
import { generateForms } from "../impl/generateForms.ts";
import { useTempProject } from "./impl/useTempProject.ts";

const { path, put, read } = useTempProject();

it("writes forms typed by FormField, with notes as comments", () => {
  put("in/contacts.json", {
    description: "Contacts.",
    fields: [
      { id: "name", name: "Name", $comment: "First." },
      { id: "old", name: "Old", $off: true },
    ],
  });
  generateForms({ sourceDir: path("in"), outFile: path("out/forms.ts") });
  const text = read("out/forms.ts");
  expect(text).toContain('import type { FormField } from "arrmatura-meta";');
  expect(text).toContain('  // First.\n    { id: "name", name: "Name" },');
  expect(text).toContain('// { id: "old", name: "Old" },');
  expect(text).toContain("} satisfies Record<string, FormField[]>;");
});

it("puts the fields of the extended form first, the picked ones, none required when partial", () => {
  put("in/base.json", { fields: [{ id: "a", required: true }, { id: "b" }] });
  put("in/child.json", { extends: "base", pick: ["a"], partial: true, fields: [{ id: "c" }] });
  generateForms({ sourceDir: path("in"), outFile: path("out/forms.ts") });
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
  expect(() => generateForms({ sourceDir: path("in"), outFile: path("out/forms.ts") })).toThrow("an extends cycle");
});

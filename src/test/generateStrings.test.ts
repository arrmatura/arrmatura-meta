import { expect, it } from "bun:test";
import { generateStrings } from "../impl/generateStrings.ts";
import { useTempProject } from "./impl/useTempProject.ts";

const { path, put, read } = useTempProject();

it("writes one exported object per strings area", () => {
  put("in/app.json", { title: "Alex", nested: { ok: "OK" } });
  generateStrings({ sourceDir: path("in"), outFile: path("out/strings.ts") });
  const text = read("out/strings.ts");
  expect(text).toContain("export const app = {");
  expect(text).toContain('"title": "Alex"');
  expect(text).toContain('"ok": "OK"');
});

it("writes a language's overlay only", () => {
  put("in/app.json", { title: "Alex", "title:nl": "Alex NL" });
  generateStrings({ sourceDir: path("in"), outFile: path("out/nl.strings.ts"), lang: "nl" });
  expect(read("out/nl.strings.ts")).toContain("Alex NL");
});

it("refuses an area that is not an object", () => {
  put("in/app.json", ["a"]);
  expect(() => generateStrings({ sourceDir: path("in"), outFile: path("out/s.ts") })).toThrow(
    "app.json: expected an object"
  );
});

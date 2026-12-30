import { expect, it } from "bun:test";
import { generateEnumsTypes } from "../impl/generateEnumsTypes.ts";
import { useTempProject } from "./impl/useTempProject.ts";

const { path, put, read } = useTempProject();

it("writes a Zod enum and its type per vocabulary", () => {
  put("in/gender.json", { $comment: "Genders.", items: [{ id: "male" }, { id: "female" }] });
  generateEnumsTypes({ sourceDir: path("in"), outFile: path("out/enums-types.ts") });
  const text = read("out/enums-types.ts");
  expect(text).toContain('import { z } from "zod";');
  expect(text).toContain('/**\n * Genders.\n */\nexport const ZGender = z.enum(["male", "female"]);');
  expect(text).toContain("export type TGender = z.infer<typeof ZGender>;");
});

it("names an item without a string id", () => {
  put("in/gender.json", { items: [{ name: "male" }] });
  expect(() => generateEnumsTypes({ sourceDir: path("in"), outFile: path("out/e.ts") })).toThrow(
    'gender.json: every item needs a string "id"'
  );
});

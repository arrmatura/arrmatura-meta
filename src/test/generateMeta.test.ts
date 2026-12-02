import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateMeta } from "../generateMeta.ts";

let root = "";
const metaDir = () => join(root, ".meta");
const outDir = () => join(root, "out");
const put = (path: string, data: unknown) => {
  const file = join(metaDir(), path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(data));
};
const read = (name: string) => readFileSync(join(outDir(), name), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generate-meta-"));
  put("enums/gender.json", { items: [{ id: "male", name: "male", "name:nl": "man" }] });
  put("forms/contacts.json", { fields: [{ id: "name", name: "Name", "name:nl": "Naam" }] });
  put("strings/app.json", { title: "Alex", "title:nl": "Alex NL" });
  put("structs/byGender.json", { fields: [{ id: "gender", type: "enum", typeSpec: "gender", required: true }] });
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("generateMeta", () => {
  it("writes one module per source, the Zod ones too", () => {
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    expect(readdirSync(outDir()).sort()).toEqual([
      "enums-types.ts",
      "enums.ts",
      "forms.ts",
      "index.ts",
      "strings.ts",
      "structs.ts",
    ]);
    expect(read("forms.ts")).toContain('import type { FormField } from "arrmatura-meta";');
    expect(read("enums-types.ts")).toContain('export const ZGender = z.enum(["male"]);');
    expect(read("enums.ts")).toContain("export const GENDER_ENUM = [");
    expect(read("enums.ts")).toContain("export const ENUMS = {\n  gender: GENDER_ENUM,\n} as const;");
    expect(read("structs.ts")).toContain("gender: ZGender,");
  });

  it("writes a language's overlay of the translatable modules alone", () => {
    generateMeta({ metaDir: metaDir(), outDir: outDir(), lang: "nl" });
    expect(readdirSync(outDir()).sort()).toEqual(["nl.enums.ts", "nl.forms.ts", "nl.strings.ts"]);
    expect(read("nl.forms.ts")).toContain('{ id: "name", name: "Naam" }');
  });

  it("writes the barrel index.ts over every module of the run, APIs too", () => {
    rmSync(join(metaDir(), "forms"), { recursive: true });
    put("apis/contract.json", { items: [{ id: "ping", input: "byGender", output: "byGender" }] });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    const lines = read("index.ts")
      .split("\n")
      .filter((line) => line.startsWith("export"));
    expect(lines).toEqual([
      'export * from "./contract";',
      'export * from "./enums";',
      'export * from "./enums-types";',
      'export * from "./strings";',
      'export * from "./structs";',
    ]);
  });

  it("keeps a hand-written index.ts", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mkdirSync(outDir(), { recursive: true });
    writeFileSync(join(outDir(), "index.ts"), 'export * from "./consts";\n');
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    expect(read("index.ts")).toBe('export * from "./consts";\n');
  });

  it("skips a missing source", () => {
    rmSync(join(metaDir(), "forms"), { recursive: true });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    expect(existsSync(join(outDir(), "forms.ts"))).toBe(false);
  });

  it("refuses a form among the structs", () => {
    put("structs/contacts.json", { fields: [{ id: "name", name: "Name" }] });
    expect(() => generateMeta({ metaDir: metaDir(), outDir: outDir() })).toThrow("move it to .meta/forms");
  });

  it("writes a pattern's slash after an escaped backslash so the module parses", () => {
    put("structs/path.json", { fields: [{ id: "path", pattern: "a\\\\/b" }] });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    const structs = read("structs.ts");
    expect(structs).toContain("path: z.string().regex(/a\\\\\\/b/).optional(),");
    expect(() => new Bun.Transpiler({ loader: "ts" }).transformSync(structs)).not.toThrow();
  });

  it("takes required: false as an optional field", () => {
    put("structs/note.json", { fields: [{ id: "text", required: false }] });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    expect(read("structs.ts")).toContain("text: z.string().optional(),");
  });

  it("names a struct without fields", () => {
    put("structs/empty.json", { description: "no fields" });
    expect(() => generateMeta({ metaDir: metaDir(), outDir: outDir() })).toThrow(
      'empty.json: expected { "fields": [...] }'
    );
  });

  it("names a primitives file that is not { items }", () => {
    put("primitives.json", [{ id: "code" }]);
    expect(() => generateMeta({ metaDir: metaDir(), outDir: outDir() })).toThrow(
      'primitives.json: expected { "items": [...] }'
    );
  });

  it("names a functions file whose item has no module", () => {
    put("functions.json", { items: [{ id: "slug" }] });
    expect(() => generateMeta({ metaDir: metaDir(), outDir: outDir() })).toThrow(
      'functions.json: every item needs a string "id" and a string "from"'
    );
  });
  it("writes an API's operations with their schemas", () => {
    put("apis/testContract.json", {
      $comment: "The test API.",
      items: [
        { id: "Get", $comment: "One.", method: "GET", path: "/{id}", input: "byGender", output: "byGender" },
        { id: "list.all", input: { type: "enum", typeSpec: "gender", isMulti: true }, output: { type: "null" } },
      ],
    });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    const api = read("testContract.ts");
    expect(api).toContain(
      'import { z } from "zod";\nimport { ZGender } from "./enums-types";\nimport { ZByGender } from "./structs";'
    );
    expect(api).toContain("/**\n * The test API.\n */\nexport const TEST_CONTRACT = {");
    expect(api).toContain(
      '  /**\n   * One.\n   */\n  Get: {\n    method: "GET",\n    path: "/{id}",\n    input: ZByGender,'
    );
    expect(api).toContain('  "list.all": {\n    input: z.array(ZGender),\n    output: z.null(),\n  },\n} as const;');
    expect(() => new Bun.Transpiler({ loader: "ts" }).transformSync(api)).not.toThrow();
  });

  it("imports a schema written in code by its functions.json name, in an API and a struct", () => {
    put("functions.json", { items: [{ id: "ZGrant", from: "./grants.ts" }] });
    put("structs/token.json", {
      fields: [{ id: "grant", type: "object", typeSpec: "ZGrant", nullable: true, required: true }],
    });
    put("apis/contract.json", { items: [{ id: "Grant", input: "ZGrant", output: "token" }] });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    expect(read("structs.ts")).toContain('import { ZGrant } from "./grants.ts";');
    expect(read("structs.ts")).toContain("grant: ZGrant.nullable(),");
    expect(read("contract.ts")).toContain('import { ZGrant } from "./grants.ts";\nimport { ZToken } from "./structs";');
    expect(read("contract.ts")).not.toContain("zod");
  });

  it("writes readOnly and examples as JSON Schema meta, a document's title, and a catchall", () => {
    put("primitives.json", { items: [{ id: "scalar", type: "union", typeSpec: "string|number" }] });
    put("structs/site.json", {
      title: "Site",
      description: "One site.",
      catchall: "scalar",
      fields: [
        { id: "region", hint: "Region", examples: ["NORTH"] },
        { id: "ts", type: "number", hint: "Stamp", readOnly: true },
        { id: "name", hint: "Name" },
      ],
    });
    generateMeta({ metaDir: metaDir(), outDir: outDir() });
    const structs = read("structs.ts");
    expect(structs).toContain('region: z.string().optional().meta({"description":"Region","examples":["NORTH"]}),');
    expect(structs).toContain('ts: z.number().optional().meta({"description":"Stamp","readOnly":true}),');
    expect(structs).toContain('name: z.string().optional().describe("Name"),');
    expect(structs).toContain('}).catchall(ZScalar).meta({"title":"Site","description":"One site."});');
    expect(() => new Bun.Transpiler({ loader: "ts" }).transformSync(structs)).not.toThrow();
  });

  it("names an API's schema the model lacks", () => {
    put("apis/contract.json", { items: [{ id: "Get", input: "nothing", output: "byGender" }] });
    expect(() => generateMeta({ metaDir: metaDir(), outDir: outDir() })).toThrow(
      'contract.Get.input: "nothing" is no struct, primitive or schema of functions.json'
    );
  });

  it("refuses an API named after a generated module", () => {
    put("apis/forms.json", { items: [] });
    expect(() => generateMeta({ metaDir: metaDir(), outDir: outDir() })).toThrow("forms.json: an API takes the name");
  });
});

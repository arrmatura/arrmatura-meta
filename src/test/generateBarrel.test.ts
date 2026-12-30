import { expect, it, vi } from "bun:test";
import { generateBarrel } from "../impl/generateBarrel.ts";
import { useTempProject } from "./impl/useTempProject.ts";

const { path, put, read } = useTempProject();

it("exports every module, sorted and extensionless", () => {
  generateBarrel({ modules: ["structs", "enums"], metaDir: path(".meta"), outFile: path("out/index.ts") });
  expect(read("out/index.ts")).toEndWith('export * from "./enums";\nexport * from "./structs";\n');
});

it("keeps a hand-written index.ts and warns", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  put("out/index.ts", 'export * from "./consts";\n');
  generateBarrel({ modules: ["enums"], metaDir: path(".meta"), outFile: path("out/index.ts") });
  expect(read("out/index.ts")).toBe('export * from "./consts";\n');
  expect(warn).toHaveBeenCalled();
});

it("rewrites a generated barrel", () => {
  generateBarrel({ modules: ["enums"], metaDir: path(".meta"), outFile: path("out/index.ts") });
  generateBarrel({ modules: ["forms"], metaDir: path(".meta"), outFile: path("out/index.ts") });
  expect(read("out/index.ts")).toContain('export * from "./forms";');
  expect(read("out/index.ts")).not.toContain("enums");
});

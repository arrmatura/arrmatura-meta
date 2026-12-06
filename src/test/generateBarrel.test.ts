import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateBarrel } from "../impl/generateBarrel.ts";

let root = "";
const put = (path: string, data: unknown) => {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const read = (path: string) => readFileSync(join(root, path), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generateBarrel-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

it("exports every module, sorted and extensionless", () => {
  generateBarrel({ modules: ["structs", "enums"], metaDir: join(root, ".meta"), outFile: join(root, "out/index.ts") });
  expect(read("out/index.ts")).toEndWith('export * from "./enums";\nexport * from "./structs";\n');
});

it("keeps a hand-written index.ts and warns", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  put("out/index.ts", 'export * from "./consts";\n');
  generateBarrel({ modules: ["enums"], metaDir: join(root, ".meta"), outFile: join(root, "out/index.ts") });
  expect(read("out/index.ts")).toBe('export * from "./consts";\n');
  expect(warn).toHaveBeenCalled();
});

it("rewrites a generated barrel", () => {
  generateBarrel({ modules: ["enums"], metaDir: join(root, ".meta"), outFile: join(root, "out/index.ts") });
  generateBarrel({ modules: ["forms"], metaDir: join(root, ".meta"), outFile: join(root, "out/index.ts") });
  expect(read("out/index.ts")).toContain('export * from "./forms";');
  expect(read("out/index.ts")).not.toContain("enums");
});

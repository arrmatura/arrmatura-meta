import { afterEach, beforeEach, expect, it, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateApis } from "../impl/generateApis.ts";

let root = "";
const put = (path: string, data: unknown) => {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
};
const read = (path: string) => readFileSync(join(root, path), "utf8");

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  root = mkdtempSync(join(tmpdir(), "generateApis-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

const run = () =>
  generateApis({
    sourceDir: join(root, "apis"),
    structsDir: join(root, "structs"),
    primitivesFile: join(root, "primitives.json"),
    functionsFile: join(root, "functions.json"),
    enumsDir: join(root, "enums"),
    outDir: join(root, "out"),
  });

it("writes an api-<name> module per API and returns the names", () => {
  put("structs/ping.json", { fields: [{ id: "n", type: "int" }] });
  put("apis/contract.json", {
    $comment: "The API.",
    items: [{ id: "Ping", method: "GET", input: "ping", output: { type: "null" } }],
  });
  expect(run()).toEqual(["api-contract"]);
  const text = read("out/api-contract.ts");
  expect(text).toContain('import { z } from "zod";\nimport { ZPing } from "./structs";');
  expect(text).toContain("/**\n * The API.\n */\nexport const CONTRACT = {");
  expect(text).toContain('  Ping: {\n    method: "GET",\n    input: ZPing,\n    output: z.null(),\n  },\n} as const;');
});

it("names a schema the model lacks and an item without an id", () => {
  put("apis/contract.json", { items: [{ id: "Get", input: "nothing", output: "nothing" }] });
  expect(run).toThrow('contract.Get.input: "nothing" is no struct, primitive or schema of functions.json');
  put("apis/contract.json", { items: [{ input: "x" }] });
  expect(run).toThrow('contract.json: every item needs a string "id"');
});

it("types the operations of each API", () => {
  put("apis/items.json", { items: [{ id: "Ping", input: { type: "null" }, output: { type: "null" } }] });
  run();
  const text = read("out/api-items.ts");
  expect(text).toContain("export type TItemsOperation = keyof typeof ITEMS;");
  expect(text).toContain(
    'export type ItemsOperations = {\n  [K in TItemsOperation]: (\n    input: z.output<(typeof ITEMS)[K]["input"]>\n  ) => Promise<z.input<(typeof ITEMS)[K]["output"]>>;\n};'
  );
  expect(text).not.toContain("ItemsParams");
});

it("writes the shared route params of an API, and names a route segment it lacks", () => {
  const items = [{ id: "GetItem", path: "/db/{kind}/{+id}", input: { type: "null" }, output: { type: "null" } }];
  put("apis/items.json", {
    params: [{ id: "kind", type: "enum", typeSpec: ["contacts", "events"], required: true }, { id: "id" }],
    items,
  });
  run();
  const text = read("out/api-items.ts");
  expect(text).toContain(
    'export const ZItemsParams = z.object({\n  kind: z.enum(["contacts", "events"]),\n  id: z.string().optional(),\n});\n\nexport type TItemsParams = z.infer<typeof ZItemsParams>;'
  );
  put("apis/items.json", { params: [{ id: "kind" }], items });
  expect(run).toThrow('items.json: GetItem: path param "id" is not in "params"');
  put("apis/items.json", { params: [{ id: "kind", type: "enum", typeSpec: ["epics", " "] }], items: [] });
  expect(run).toThrow("items.params.kind: a typeSpec list needs non-blank strings");
  put("apis/items.json", { params: [{ id: "kind", typeSpec: ["epics"] }], items: [] });
  expect(run).toThrow('items.params.kind: a typeSpec list needs type "enum"');
  put("apis/items.json", { params: [{ type: "string" }], items });
  expect(run).toThrow('items.json: expected "params": [{ "id": … }, …]');
});

it("writes the GraphQL schema of an API that asks for it to its own module", async () => {
  put("enums/status.json", { items: [{ id: "open" }, { id: "done" }] });
  const hint = 'The `status`, "quoted", ${x} \\ end';
  put("structs/job.json", { fields: [{ id: "status", type: "enum", typeSpec: "status", hint }] });
  const items = [{ id: "getJob", effect: "read", input: { type: "null" }, output: "job" }];
  put("apis/jobs.json", { graphql: true, items });
  put("apis/rest.json", { items });
  expect(run()).toEqual(["api-jobs", "api-jobs-sdl", "api-rest"]);
  const { JOBS_SDL } = await import(join(root, "out/api-jobs-sdl.ts"));
  expect(JOBS_SDL).toBe(
    `type Query {\n  getJob: Job\n}\n\ntype Job {\n  ${JSON.stringify(hint)}\n  status: Status\n}\n\nenum Status {\n  open\n  done\n}\n`
  );
  expect(read("out/api-jobs.ts")).not.toContain("_SDL");
  expect(() => read("out/api-rest-sdl.ts")).toThrow();
});

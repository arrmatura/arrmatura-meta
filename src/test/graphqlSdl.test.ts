import { expect, it } from "bun:test";
import { buildSchema } from "graphql";
import { graphqlSdl } from "../impl/graphqlSdl.ts";
import type { Model, Spec, Struct } from "../types.ts";

const model = (structs: Record<string, Struct>, primitives: Spec[] = [], functions: string[] = []): Model => ({
  structs: new Map(Object.entries(structs)),
  primitives: new Map(primitives.map((spec) => [spec.id, spec])),
  functions: new Map(functions.map((id) => [id, "./code"])),
});

const enums = new Map([
  ["status", ["draft", "done"]],
  ["kind", ["conduit-pipe", "rf"]],
]);

it("splits reads and writes, types structs as outputs and inputs, and builds", () => {
  const sdl = graphqlSdl(
    model(
      {
        base: {
          fields: [
            { id: "id", required: true, hint: "The id" },
            { id: "ts", type: "number" },
          ],
        },
        job: {
          description: "A job.",
          extends: "base",
          fields: [
            { id: "status", type: "enum", typeSpec: "status", required: true },
            { id: "kind", type: "enum", typeSpec: "kind" },
            { id: "tags", isMulti: true },
            { id: "size", type: "int", default: 1, required: true },
          ],
        },
        patch: { extends: "base", partial: true, pick: ["id"], fields: [] },
      },
      [{ id: "amount", type: "union", typeSpec: "number|string" }]
    ),
    enums,
    [
      { id: "getJob", effect: "read", hint: "Read a job.", input: "patch", output: "job" },
      { id: "saveJob", effect: "write", input: "job", output: { type: "object", typeSpec: "job", isMulti: true } },
      { id: "cost", effect: "read", input: { type: "null" }, output: "amount" },
    ]
  );
  expect(sdl).toBe(
    [
      "type Query {",
      '  "Read a job."',
      "  getJob(input: PatchInput): Job",
      "  cost: JSON",
      "}",
      "",
      "type Mutation {",
      "  saveJob(input: JobInput!): [Job!]",
      "}",
      "",
      "input PatchInput {",
      '  "The id"',
      "  id: String",
      "}",
      "",
      '"A job."',
      "type Job {",
      '  "The id"',
      "  id: String",
      "  ts: Float",
      "  status: Status",
      "  kind: String",
      "  tags: [String!]",
      "  size: Int",
      "}",
      "",
      "enum Status {",
      "  draft",
      "  done",
      "}",
      "",
      '"A job."',
      "input JobInput {",
      '  "The id"',
      "  id: String!",
      "  ts: Float",
      "  status: Status!",
      "  kind: String",
      "  tags: [String!]",
      "  size: Int",
      "}",
      "",
      '"Any JSON value."',
      "scalar JSON",
    ].join("\n")
  );
  expect(() => buildSchema(sdl)).not.toThrow();
});

it("types a self-referencing struct, and a fieldless struct or code schema as JSON", () => {
  const sdl = graphqlSdl(
    model(
      {
        node: { fields: [{ id: "children", type: "object", typeSpec: "node", isMulti: true }] },
        empty: { fields: [] },
      },
      [],
      ["ZCode"]
    ),
    enums,
    [
      { id: "tree", effect: "read", input: "empty", output: "node" },
      { id: "run", input: "ZCode", output: { type: "unknown" } },
    ]
  );
  expect(sdl).toContain("type Node {\n  children: [Node!]\n}");
  expect(sdl).toContain("tree(input: JSON): Node");
  expect(sdl).toContain("run(input: JSON): JSON");
  expect(() => buildSchema(sdl)).not.toThrow();
});

it("takes an open struct as JSON in, and as its type out", () => {
  const sdl = graphqlSdl(
    model({
      row: { loose: true, fields: [{ id: "store", required: true }] },
      child: { extends: "row", fields: [{ id: "id" }] },
      closed: { extends: "row", strict: true, fields: [{ id: "id" }] },
    }),
    enums,
    [
      { id: "save", input: "child", output: "row" },
      { id: "put", input: "closed", output: { type: "null" } },
    ]
  );
  expect(sdl).toContain("save(input: JSON!): Row");
  expect(sdl).toContain("put(input: ClosedInput!): JSON");
  expect(sdl).toContain("type Row {\n  store: String\n}");
});

it("adds no second Input to an input struct's name", () => {
  const sdl = graphqlSdl(model({ getInput: { fields: [{ id: "id" }] } }), enums, [
    { id: "get", effect: "read", input: "getInput", output: { type: "null" } },
  ]);
  expect(sdl).toContain("get(input: GetInput): JSON");
  expect(sdl).toContain("input GetInput {");
});

it("names a clash of type names, an unknown enum and a schema the model lacks", () => {
  const clash = model({ status: { fields: [{ id: "s", type: "enum", typeSpec: "status" }] } });
  expect(() =>
    graphqlSdl(clash, enums, [{ id: "get", effect: "read", input: { type: "null" }, output: "status" }])
  ).toThrow('enum status: GraphQL type "Status" is struct status already');
  const noEnum = model({ x: { fields: [{ id: "s", type: "enum", typeSpec: "nope" }] } });
  expect(() => graphqlSdl(noEnum, enums, [{ id: "get", effect: "read", input: "x", output: "x" }])).toThrow(
    'x.s: no enum "nope"'
  );
  expect(() => graphqlSdl(model({}), enums, [{ id: "get", input: "nothing", output: "x" }])).toThrow(
    'get.input: "nothing" is no struct, primitive or schema of functions.json'
  );
});

it("types a const by its value, and a union of a primitive and its own type as that type", () => {
  const sdl = graphqlSdl(
    model(
      {
        flag: {
          fields: [
            { id: "on", const: true },
            { id: "level", const: 2 },
            { id: "shape", const: { a: 1 } },
            { id: "size", type: "union", typeSpec: "count|int" },
          ],
        },
      },
      [{ id: "count", type: "int" }]
    ),
    enums,
    [{ id: "get", effect: "read", input: { type: "null" }, output: "flag" }]
  );
  expect(sdl).toContain("type Flag {\n  on: Boolean\n  level: Float\n  shape: JSON\n  size: Int\n}");
});

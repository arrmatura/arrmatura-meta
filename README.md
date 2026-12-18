# Arrmatura Meta

Arrmatura Meta is the project model generator: it turns a project's `.meta` data into its enum, form, string and Zod modules.

## Purpose

Give every sibling project one model format and one generator, so no project writes its vocabularies, forms, strings or data shapes as code.

## Use

A project lists it as `"arrmatura-meta": "file://../../libs/arrmatura-meta"` in its `devDependencies` (a library in `libs/`: `file:../arrmatura-meta`). It is private and unpublished.

| Export | What |
| --- | --- |
| `arrmatura-meta [outDir] [flags]` | The command: generates the project's model code from `.meta` into `outDir` (default `generated`). See [the model](#the-model-meta). |
| `FormField` | One field of a form: the type the generated `forms.ts` is checked against (`src/types.ts`). |

## The model (`.meta`)

Every project keeps its model as data in `.meta/` and generates its code with one command, `arrmatura-meta [outDir]` (default `generated`), which writes Zod modules too, so the project lists `zod`: an npm script `codegen:meta`, `start:meta` its `-- --watch`, and `codegen:meta` at the end of `postinstall` and first in `gates`; an app or site lists `/generated/` in `.gitignore`, while a lib keeps it tracked behind `check:fresh`, since its consumers install it from git. Beside the modules it writes the barrel `index.ts` (`export *` of each), unless a hand-written `index.ts` is there. `src/generateMeta.ts` runs the generators whose source exists; each is a file of `src/impl/` (`generateEnums.ts`, `generateEnumsTypes.ts`, `generateForms.ts`, `generateStrings.ts`, `generateStructs.ts`, `generateApis.ts`, `generateBarrel.ts`) with a test in `src/test/`, beside their shared helpers (the header and write, comment lines, the `{ items }` check, the model reader, the spec compiler). A malformed source file throws, naming the file.

| Source | Holds | Module in `outDir` | Read as |
| --- | --- | --- | --- |
| `enums/<name>.json` | A vocabulary: `{ $comment?, items: [{ id, … }] }` | `enums.ts`: `<NAME>_ENUM` rows `as const` (`brainLayers` → `BRAIN_LAYERS_ENUM`), and `ENUMS`, every one by its name; `enums-types.ts`: `Z<Name>` / `T<Name>` | `R.enums.<name>`: `enums: ENUMS` |
| `forms/<name>.json` | A `Forma` form or table columns: `{ description?, extends?, pick?, partial?, fields }` | `forms.ts`: `forms.<name>`, checked against `FormField` of `arrmatura-meta` | `R.forms.<name>` |
| `strings/<area>.json` | UI texts: an object, nested groups allowed, no arrays | `strings.ts`: `export const <area>` | `R.<area>.<key>` |
| `structs/<name>.json`, `primitives.json`, `functions.json` | Data shapes: `{ title?, description?, loose?, strict?, catchall?, extends?, fields }`; custom primitives; the functions a `refine` names | `structs.ts`: `Z<Name>` / `T<Name>`, dependencies first | Zod schemas, types |
| `apis/<name>.json` | An API: `{ $comment?, params?, graphql?, items: [{ id, …, input, output }] }`, one item per operation; its own keys (route, hint) are written as they are; `params` are specs of the `{name}` route segments its items share, and a segment it lacks throws | `api-<name>.ts`: `export const <NAME>` (`contract` → `api-contract.ts`, `CONTRACT`), `T<Name>Operation` (its names), `<Name>Operations` (a handler per operation: parsed input in, reply out); with `params`, `Z<Name>Params` / `T<Name>Params`; with `"graphql": true`, `api-<name>.graphql` (its [GraphQL schema](#graphql)) | The server's action table, the typed client and handlers; `api-firebase`'s `createHttpGraphQLCallHandler` |

A struct field or primitive spec is a string by default; `type` is `boolean`/`null`/`number`/`int`/`date`/`isoDate`/`unknown`/`email`/`url`, `primitive`/`object`/`enum` + `typeSpec` (an `enum` names one of `.meta/enums`, or a list of its values: `["a", "b"]`), `union` + `typeSpec: "a|b"`, or one `const`; `isMulti` (`minItems`, `maxItems`), `isMap`, `nullable`, `min`/`max`/`exclusiveMin`/`exclusiveMax`/`pattern`/`message`, `protocol` (a `url`'s scheme), `required` (`true`; `false` is the default), `default`, `fallback` (`.catch`), `hint` (`.describe`); with `readOnly` or `examples` (JSON Schema keywords) the hint goes in one `.meta({ description, readOnly, examples })`. `refine` is a `|` pipe: `trim`/`toLowerCase`/`toUpperCase` first, then primitive or struct ids (`.pipe`) and `functions.json` functions (`{ items: [{ id, from }] }`, `.transform`). A struct is `loose`/`strict`, or `extends` a parent (`pick`, `partial`); `catchall` checks unknown keys against a struct, primitive or intrinsic id; a `title` makes it a document, with `title` and `description` in its `.meta()`. The generated modules import each other extensionless (`./enums-types`, `./structs`), so a project needs no `allowImportingTsExtensions`. The full spec: `Spec` in `src/types.ts`.

`functions.json` lists the code the model names, each `{ id, from }`: a function a `refine` step names, or a schema written in code that a struct field (`type: "object"`) or an API names (`ZAccessGrant` from `api-google/shared`). An API's `input` or `output` is a struct or primitive id, a spec without `id` (`{ "type": "object", "typeSpec": "item", "isMulti": true }`, `{ "type": "null" }`), or such a schema.

### GraphQL

An API with `"graphql": true` also gets `api-<name>.graphql`, the GraphQL SDL of its operations (`src/impl/graphqlSdl.ts`). It is no module, so the barrel leaves it out. A project imports it as text (`import ACTIONS_SDL from "./generated/api-actions.graphql"`): it needs an esbuild `--loader:.graphql=text`, a `declare module "*.graphql"` with a default `string`, and a text loader in its test runner. The SDL follows these rules:

- An operation with `effect: "read"` is a field of `Query`; any other is a field of `Mutation`. Its input is the one argument `input`, non-null when the input struct has a `required` field; `{ "type": "null" }` takes no argument.
- A struct is a `type` as an output and an `input` type `<Name>Input` as an input (`<Name>` when it already ends in `Input`), with `extends`, `pick`, `partial` and `$off` applied. The `description` and the fields' `hint` become GraphQL descriptions.
- An enum of `.meta/enums` is a GraphQL `enum` when every value is a GraphQL name; otherwise it is `String` (`conduit-pipe` is no name).
- The scalar `JSON` stands for what GraphQL cannot type: a union of different types, `isMap`, `null`, `unknown`, a code schema, a struct without fields. An open struct (`loose`, `catchall`, or a parent's, unless `strict`) is `JSON` as an input, since a GraphQL input object takes its own fields only; as an output it is its type.
- An input field is non-null when `required` with no `default`. Every output is nullable, so one row that breaks the model nulls its field, not the whole reply.
- Two sources that would share one GraphQL name throw, as does an operation id that is no GraphQL name.

| Flag | Does |
| --- | --- |
| `--meta=<dir>` | The model folder, when it is not `./.meta` (a workspace package: `--meta=../../.meta`). |
| `--overlay=<lang>` | Writes that language's overlay of `enums`, `forms` and `strings` as `<lang>.<module>.ts`: only the `<key>:<lang>` translations, rows matched by `id`. |
| `--watch` | Regenerates on every `.json` change under the model folder; a broken file is reported and the watch goes on. |

How a project wires and edits it, and the gotchas: the `arrmatura-web` skill's [metadata.md](../../extensions/arrmatura-web-plugin/skills/arrmatura-web/docs/metadata.md).

## Gates

`npm run gates`: dependency check, folder structure, typecheck, lint, tests.

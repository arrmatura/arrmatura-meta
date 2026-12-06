/**
 * One field of a `.meta/forms` form: a `Forma` field or a table column. The generated `forms.ts` checks every form
 * against it, so a malformed `.json` fails the project's typecheck. A language overlay holds `id` and the
 * translated keys alone.
 */
export type FormField = {
  id: string;
  /** The data key the field edits, when it is not `id`. */
  field?: string;
  tab?: string;
  group?: string;
  name?: string;
  /** The Forma field type, or the `TableCell.<Type>` of a column; none is text. */
  type?: string;
  /** `type` switched off: a `2` suffix disables an attribute. */
  type2?: string;
  /** The `R.enums` vocabulary of an `enum` or `radio`, the form of an `object`, the kind a `ref` names. */
  typeSpec?: string;
  /** The value is a list of `type`/`typeSpec`. */
  isMulti?: boolean;
  /** On a `group` field: its fields side by side, not stacked. */
  isHorizontal?: boolean;
  /** The value is a string-keyed map of `type`/`typeSpec`. */
  isMap?: boolean;
  /** The value may be `null`. */
  nullable?: boolean;
  /** The least / greatest text length or number. */
  min?: number;
  max?: number;
  /** The number is more than / less than this. */
  exclusiveMin?: number;
  exclusiveMax?: number;
  /** A `url`'s scheme pattern. */
  protocol?: string;
  /** A regular expression the text matches, and the `message` when it does not. */
  pattern?: string;
  message?: string;
  /** The value is a list of at least / at most so many items. */
  minItems?: number;
  maxItems?: number;
  /** The value when the input is invalid (`.catch`). */
  fallback?: unknown;
  /** The one value it may hold (`z.literal`). */
  const?: unknown;
  /** A `|` pipe of `trim`/`toLowerCase`/`toUpperCase`, then primitive or struct checks and `.meta/functions.json` functions. */
  refine?: string;
  /** A predicate (`format=enum`): the form shows the field only while it holds. */
  visible?: string;
  /** On a table column: off until the Columns menu shows it. */
  hidden?: boolean;
  required?: string | boolean;
  disabled?: string | boolean;
  /** The value when the input has none. */
  default?: unknown;
  /** On a table column: its CSS grid track. */
  width?: string;
  hint?: string;
  placeholder?: string;
  example?: string;
};

/** A `{ items }` source: a vocabulary of `.meta/enums`, `primitives.json`, `functions.json`; a `$comment` is its note. */
export type ItemsSource = { $comment?: string; items: Record<string, unknown>[] };

/**
 * A value's spec: a struct field (with `id`), a custom primitive (with `id`, never `required`), or an API's input or
 * output (no `id`).
 *
 * - `type`: none is a string; `boolean`/`null`/`number`/`int`/`date` (ISO datetime)/`isoDate`/`unknown`/`email`/`url` are
 *   intrinsic; `primitive`/`object`/`enum` name `typeSpec` (an `object` a struct, or a schema of `functions.json`; an `enum`
 *   an enum of `.meta/enums`, or a list of its values: `["a", "b"]`);
 *   `union` names `a|b`, each a struct, a primitive or an intrinsic. `const` makes it that one literal value.
 * - `min`/`max` (inclusive), `exclusiveMin`/`exclusiveMax`, `pattern` (+ `message`, also a format's error), `protocol`
 *   (a `url`'s scheme pattern) limit the one value; `isMulti` (`minItems`, `maxItems`)
 *   makes it a list, `isMap` a string-keyed map.
 * - `refine`: a `|` pipe, left to right. `trim`/`toLowerCase`/`toUpperCase` come first and normalise the text before
 *   its limits and format; then a primitive or struct id is `.pipe(Z<Id>)` (a further check), and a function of the
 *   functions file is `.transform((value) => fn(value))`, both on the whole value.
 * - `nullable`, `required` (a field's boolean: `true` required, `false` the default), `default` (`.default`),
 *   `fallback` (`.catch`), `hint` (`.describe`).
 * - `readOnly` (server-managed) and `examples` (sample values of an open vocabulary) are JSON Schema keywords: with
 *   either, the hint goes in one `.meta({ description, readOnly, examples })`.
 */
export type Spec = {
  id: string;
  type?: string;
  typeSpec?: string | string[];
  const?: unknown;
  min?: number;
  max?: number;
  exclusiveMin?: number;
  exclusiveMax?: number;
  pattern?: string;
  protocol?: string;
  message?: string;
  isMulti?: boolean;
  minItems?: number;
  maxItems?: number;
  isMap?: boolean;
  refine?: string;
  nullable?: boolean;
  required?: unknown;
  default?: unknown;
  fallback?: unknown;
  hint?: string;
  readOnly?: boolean;
  examples?: unknown[];
  $comment?: string;
  $off?: boolean;
};

/**
 * A `<name>.json` struct: `extends` another struct (only its `pick`ed fields, all optional when `partial`), then its
 * own fields; `loose` keeps unknown keys, `strict` rejects them, `catchall` checks them against a struct, primitive or
 * intrinsic id. A `title` makes it a document: `title` and `description` go in its `.meta()` (JSON Schema).
 */
export type Struct = {
  title?: string;
  description?: string;
  loose?: boolean;
  strict?: boolean;
  catchall?: string;
  extends?: string;
  pick?: string[];
  partial?: boolean;
  fields: Spec[];
};

/**
 * What a spec may name: the custom primitives, the structs by name, and the code of `functions.json` (a `refine`
 * function, or a schema written in code), each id with the module that exports it.
 */
export type Model = {
  primitives: Map<string, Spec>;
  structs: Map<string, Struct>;
  functions: Map<string, string>;
};

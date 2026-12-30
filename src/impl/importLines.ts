/**
 * The import lines of a generated Zod module, sorted: the `code` ids from their modules (`functions`) and `zod`,
 * then `enums` from the enum module `./enums-types` and `refs` from the struct module `./structs`.
 * The local ones are extensionless, so a project needs no `allowImportingTsExtensions`.
 */
export function importLines({
  functions,
  code,
  enums,
  refs = new Set(),
}: {
  functions: Map<string, string>;
  code: Set<string>;
  enums: Set<string>;
  refs?: Set<string>;
}) {
  const fromCode = Object.entries(Object.groupBy([...code].sort(), (id) => functions.get(id) ?? "")).map(
    ([from, ids]) => `import { ${(ids ?? []).join(", ")} } from "${from}";`
  );
  const local = (names: Set<string>, from: string) =>
    names.size ? [`import { ${[...names].sort().join(", ")} } from "${from}";`] : [];
  return [
    ...[...fromCode, `import { z } from "zod";`].sort(),
    ...local(enums, "./enums-types"),
    ...local(refs, "./structs"),
  ].join("\n");
}

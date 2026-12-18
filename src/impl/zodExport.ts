import { capitalize } from "ultimus";

/** The source lines of a schema `Z<Id>`, its value `expr`, and of its type `T<Id>`. */
export function zodExport(id: string, expr: string) {
  const Name = capitalize(id);
  return [`export const Z${Name} = ${expr};`, "", `export type T${Name} = z.infer<typeof Z${Name}>;`];
}

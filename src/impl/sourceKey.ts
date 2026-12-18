/** An object key as source: bare when it is an identifier, else quoted. */
export function sourceKey(name: string) {
  return /^[A-Za-z_$][\w$]*$/.test(name) ? name : JSON.stringify(name);
}

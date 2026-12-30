import { afterEach, beforeEach, vi } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A fresh temp folder per test of the calling file, with `console.log` silenced: `put` writes what is no text as JSON. */
export function useTempProject() {
  let root = "";
  const path = (name: string) => join(root, name);

  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    root = mkdtempSync(join(tmpdir(), "arrmatura-meta-"));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  return {
    path,
    put(name: string, data: unknown) {
      const file = path(name);
      mkdirSync(join(file, ".."), { recursive: true });
      writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data));
    },
    read: (name: string) => readFileSync(path(name), "utf8"),
  };
}

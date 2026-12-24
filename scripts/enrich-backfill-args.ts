/** `[--dry-run | --apply] [--limit <n>]`; null for anything else. Without a mode it is a rehearsal. */
export function parseBackfillArgs(argv: readonly string[]): { apply: boolean; limit?: number } | null {
  let mode: "--apply" | "--dry-run" | undefined;
  let limit: number | undefined;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if ((arg === "--apply" || arg === "--dry-run") && !mode) {
      mode = arg;
    } else if (arg === "--limit" && limit === undefined && /^[1-9]\d{0,6}$/.test(argv[index + 1] ?? "")) {
      limit = Number(argv[(index += 1)]);
    } else {
      return null; // a mistyped flag must never turn into a write
    }
  }
  return { apply: mode === "--apply", limit };
}

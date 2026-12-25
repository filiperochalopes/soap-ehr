import { EtlFailure } from "./failure";

export type EtlArguments = { command: "plan" | "run" | "verify"; dryRun: boolean };

const COMMANDS = new Set(["plan", "run", "verify"]);

/** `pnpm omop:etl <plan [--dry-run]|run|verify>`: anything else is a usage error, never silently ignored. */
export function parseArgs(argv: readonly string[]): EtlArguments {
  const [command, ...flags] = argv;
  if (!command || !COMMANDS.has(command)) {
    throw new EtlFailure("usage");
  }
  if (flags.length === 0) {
    return { command: command as EtlArguments["command"], dryRun: false };
  }
  if (command === "plan" && flags.length === 1 && flags[0] === "--dry-run") {
    return { command: "plan", dryRun: true };
  }
  throw new EtlFailure("usage");
}

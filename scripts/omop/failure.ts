import { PrivacyFailure } from "../../app/lib/privacy/failure";

/** Fixed reasons an ETL step can stop. Whatever is stored or printed is one of these labels, never a message. */
export type EtlFailureCode =
  | "already_running"
  | "configuration"
  | "database_error"
  | "no_published_generation"
  | "privacy_incomplete"
  | "privacy_violation"
  | "publication_failed"
  | "source_read"
  | "unexpected"
  | "usage"
  | "verification_failed";

export class EtlFailure extends Error {
  readonly code: EtlFailureCode;

  constructor(code: EtlFailureCode) {
    super(code);
    this.name = "EtlFailure";
    this.code = code;
  }
}

/**
 * The only text that may reach `etl_run.error_message`, stdout or a log for a thrown value. A driver error can carry
 * SQL with parameters and a privacy error can sit next to a note, so nothing from `error.message` is ever used.
 */
export function failureLabel(error: unknown): string {
  if (error instanceof EtlFailure) {
    return error.code;
  }
  if (error instanceof PrivacyFailure) {
    return `privacy_incomplete:${error.code}`;
  }
  if (error instanceof Error && typeof (error as { code?: unknown }).code === "string") {
    return "database_error"; // pg and Prisma errors carry a string code; the message is dropped on purpose
  }
  return "unexpected";
}

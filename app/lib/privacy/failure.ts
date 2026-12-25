/** Why protection could not be completed. The code is a fixed label: never text, SQL, names or a driver message. */
export type PrivacyFailureCode =
  | "incomplete_detection"
  | "invalid_span"
  | "invalid_text"
  | "ner_busy"
  | "ner_contract"
  | "ner_http"
  | "ner_timeout"
  | "ner_unavailable"
  | "ner_unconfigured"
  | "text_too_long";

export class PrivacyFailure extends Error {
  readonly code: PrivacyFailureCode;

  constructor(code: PrivacyFailureCode) {
    super(code);
    this.name = "PrivacyFailure";
    this.code = code;
  }
}

/** Typed scraper errors so callers can map failures to HTTP responses/job retries. */
export type ScrapeErrorCode =
  | "INVALID_URL"
  | "DNS"
  | "NETWORK"
  | "TIMEOUT"
  | "BLOCKED"
  | "HTTP"
  | "PARSE"
  | "PLAYWRIGHT";

export class ScrapeError extends Error {
  readonly code: ScrapeErrorCode;

  constructor(message: string, code: ScrapeErrorCode) {
    super(message);
    this.name = "ScrapeError";
    this.code = code;
  }
}
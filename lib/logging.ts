import { redactSecrets } from "./errors";

const secretsBySource = new Map<string, string>();
const MAX_LOG_LENGTH = 8192;

export function setLogSecret(source: string, value: string | null | undefined): void {
  if (value) secretsBySource.set(source, value);
  else secretsBySource.delete(source);
}

export function replaceLogSecrets(prefix: string, entries: Iterable<readonly [string, string]>): void {
  for (const source of secretsBySource.keys()) {
    if (source.startsWith(prefix)) secretsBySource.delete(source);
  }
  for (const [source, value] of entries) {
    if (source.startsWith(prefix) && value) secretsBySource.set(source, value);
  }
}

export function __logSecretSourceCountForTests(prefix = ""): number {
  return [...secretsBySource.keys()].filter((source) => source.startsWith(prefix)).length;
}

export function logError(event: string, error: unknown, context: Record<string, string | number> = {}): void {
  const code = error instanceof Error && "code" in error ? error.code : undefined;
  const detail = error instanceof Error
    ? { name: error.name, message: error.message, stack: error.stack,
      code: typeof code === "bigint" ? String(code) : typeof code === "number" || typeof code === "string" ? code : undefined }
    : { message: String(error) };
  const secrets = [...new Set(secretsBySource.values())];
  const entry = { timestamp: new Date().toISOString(), level: "error", event, ...context, ...detail };
  // Redact values before serialization and shorten values rather than JSON syntax.
  let maximumLength = MAX_LOG_LENGTH;
  let message: string;
  do {
    message = JSON.stringify(entry, (_key, value: unknown) => typeof value === "string" ? redactSecrets(value, secrets, maximumLength) : value);
    maximumLength = Math.floor(maximumLength / 2);
  } while (Buffer.byteLength(message) > MAX_LOG_LENGTH && maximumLength > 0);
  if (Buffer.byteLength(message) > MAX_LOG_LENGTH) {
    message = JSON.stringify({ timestamp: entry.timestamp, level: "error", event: redactSecrets(event, secrets, 100),
      message: redactSecrets(detail.message, secrets), truncated: true });
  }
  console.error(message);
}

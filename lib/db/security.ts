import { randomUUID } from "node:crypto";
import { SECURITY_SESSION_PAGE_SIZE } from "../contracts";
import { DomainError } from "../errors";
import { statement, transaction } from "./core";

export const PERMANENT_CREDENTIAL_EXPIRY = 0;
export const MAX_BROWSER_SESSIONS = 100;

export function passwordRevision(): number {
  const value = (statement("SELECT value FROM settings WHERE key = 'password_revision'").get() as { value: string } | undefined)?.value;
  const revision = Number(value ?? 0);
  return Number.isSafeInteger(revision) && revision >= 0 ? revision : 0;
}

function incrementPasswordRevision(): void {
  statement(`INSERT INTO settings (key, value) VALUES ('password_revision', '1')
    ON CONFLICT(key) DO UPDATE SET value = CAST(value AS INTEGER) + 1`).run();
}

function trimBrowserSessions(): void {
  statement("DELETE FROM sessions WHERE rowid NOT IN (SELECT rowid FROM sessions ORDER BY rowid DESC LIMIT ?)").run(MAX_BROWSER_SESSIONS);
}

export function auditEvent(action: string, target: string): void {
  statement("INSERT INTO audit_events (id, action, target, created_at) VALUES (?, ?, ?, ?)").run(randomUUID(), action, target, new Date().toISOString());
  statement("DELETE FROM audit_events WHERE id IN (SELECT id FROM audit_events ORDER BY created_at DESC LIMIT -1 OFFSET 10000)").run();
}

export function listAuditEvents(): Array<{ id: string; action: string; target: string; createdAt: string }> {
  return statement("SELECT id, action, target, created_at createdAt FROM audit_events ORDER BY created_at DESC LIMIT 100").all() as ReturnType<typeof listAuditEvents>;
}

export function persistSession(id: string, expiresAt: number, fingerprint: string, now: number): void {
  transaction(() => {
    statement("DELETE FROM sessions WHERE expires_at <= ? OR fingerprint != ?").run(now, fingerprint);
    statement("INSERT INTO sessions (id, expires_at, fingerprint) VALUES (?, ?, ?)").run(id, expiresAt, fingerprint);
    trimBrowserSessions();
    auditEvent("session.create", id);
  });
}

export function sessionExists(id: string, fingerprint: string, now: number): boolean {
  return Boolean(statement("SELECT 1 FROM sessions WHERE id = ? AND fingerprint = ? AND expires_at > ?").get(id, fingerprint, now));
}

export function revokeOtherPasswordSessions(fingerprint: string): void {
  statement("DELETE FROM sessions WHERE fingerprint != ?").run(fingerprint);
}

export function removeSession(id: string): void { statement("DELETE FROM sessions WHERE id = ?").run(id); }

export function securityState(requestedPage = 1): {
  sessions: Array<{ id: string; expiresAt: number }>;
  sessionPagination: { page: number; pageSize: number; total: number };
  tokens: Array<{ id: string; name: string; scope: string; expiresAt: number; createdAt: number }>;
} {
  return transaction(() => {
    const now = Date.now();
    statement("DELETE FROM sessions WHERE expires_at <= ?").run(now);
    trimBrowserSessions();
    const total = Number((statement("SELECT COUNT(*) total FROM sessions").get() as { total: number }).total);
    const page = Math.min(requestedPage, Math.max(1, Math.ceil(total / SECURITY_SESSION_PAGE_SIZE)));
    return {
      sessions: statement("SELECT id, expires_at expiresAt FROM sessions ORDER BY rowid DESC LIMIT ? OFFSET ?")
        .all(SECURITY_SESSION_PAGE_SIZE, (page - 1) * SECURITY_SESSION_PAGE_SIZE) as ReturnType<typeof securityState>["sessions"],
      sessionPagination: { page, pageSize: SECURITY_SESSION_PAGE_SIZE, total },
      tokens: statement("SELECT id, name, scope, expires_at expiresAt, created_at createdAt FROM api_tokens WHERE expires_at = ? OR expires_at > ? ORDER BY created_at DESC")
        .all(PERMANENT_CREDENTIAL_EXPIRY, now) as ReturnType<typeof securityState>["tokens"],
    };
  });
}

export function passwordOverride(): string | null {
  return (statement("SELECT value FROM settings WHERE key = 'password_override'").get() as { value: string } | undefined)?.value ?? null;
}

export function upgradePasswordOverride(expected: string, replacement: string): boolean {
  return statement("UPDATE settings SET value = ? WHERE key = 'password_override' AND value = ?").run(replacement, expected).changes === 1;
}

export function savePasswordOverride(value: string): void {
  transaction(() => {
    statement("INSERT OR REPLACE INTO settings (key, value) VALUES ('password_override', ?)").run(value);
    incrementPasswordRevision();
    statement("DELETE FROM sessions").run();
    statement("DELETE FROM api_tokens").run();
    auditEvent("security.password.change", "all-sessions-and-tokens");
  });
}

export function saveInitialPasswordOverride(value: string): boolean {
  return transaction(() => {
    if (statement("SELECT 1 FROM settings WHERE key = 'password_override'").get()) return false;
    statement("INSERT INTO settings (key, value) VALUES ('password_override', ?)").run(value);
    incrementPasswordRevision();
    statement("DELETE FROM sessions").run();
    statement("DELETE FROM api_tokens").run();
    auditEvent("security.password.change", "initial-setup");
    return true;
  });
}

export function saveApiToken(id: string, name: string, digest: string, scope: string, expiresAt: number): void {
  transaction(() => {
    statement("DELETE FROM api_tokens WHERE expires_at != ? AND expires_at <= ?").run(PERMANENT_CREDENTIAL_EXPIRY, Date.now());
    if ((statement("SELECT COUNT(*) total FROM api_tokens").get() as { total: number }).total >= 100) throw new DomainError("最多创建 100 个访问凭据", 409);
    statement("INSERT INTO api_tokens VALUES (?, ?, ?, ?, ?, ?)").run(id, name, digest, scope, expiresAt, Date.now());
    auditEvent("security.token.create", id);
  });
}

export function apiTokenValid(digest: string, write: boolean): boolean {
  return Boolean(statement("SELECT 1 FROM api_tokens WHERE digest = ? AND (expires_at = ? OR expires_at > ?) AND (scope = 'write' OR ? = 0)")
    .get(digest, PERMANENT_CREDENTIAL_EXPIRY, Date.now(), Number(write)));
}

export function revokeCredential(id: string, kind: "session" | "token"): void {
  transaction(() => {
    statement(`DELETE FROM ${kind === "session" ? "sessions" : "api_tokens"} WHERE id = ?`).run(id);
    auditEvent(`security.${kind}.revoke`, id);
  });
}

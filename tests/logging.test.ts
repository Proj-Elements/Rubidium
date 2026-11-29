import assert from "node:assert/strict";
import { test } from "node:test";
import { __logSecretSourceCountForTests, logError, replaceLogSecrets, setLogSecret } from "../lib/logging";

test("log redaction follows active credential sources without retaining rotation history", (context) => {
  const prefix = "test:rotation:";
  const source = `${prefix}password`;
  const messages: string[] = [];
  context.mock.method(console, "error", (message: string) => messages.push(message));
  try {
    setLogSecret(source, "first-rotation-password");
    logError("test.before-rotation", new Error("first-rotation-password"));
    assert.doesNotMatch(messages.pop() ?? "", /first-rotation-password/);

    for (let index = 0; index < 1000; index += 1) {
      setLogSecret(source, `rotated-password-${index}`);
      assert.equal(__logSecretSourceCountForTests(prefix), 1);
    }
    logError("test.after-rotation", new Error("rotated-password-999"));
    assert.doesNotMatch(messages.pop() ?? "", /rotated-password-999/);
    logError("test.old-value", new Error("first-rotation-password"));
    assert.match(messages.pop() ?? "", /first-rotation-password/);

    setLogSecret(`${prefix}shared-device`, "shared-channel-token");
    setLogSecret(`${prefix}shared-password`, "shared-channel-token");
    setLogSecret(`${prefix}shared-password`, "current-password");
    logError("test.shared-source", new Error("shared-channel-token"));
    assert.doesNotMatch(messages.pop() ?? "", /shared-channel-token/);
    setLogSecret(`${prefix}shared-device`, null);
    logError("test.removed-source", new Error("shared-channel-token"));
    assert.match(messages.pop() ?? "", /shared-channel-token/);
  } finally {
    replaceLogSecrets(prefix, []);
  }
  assert.equal(__logSecretSourceCountForTests(prefix), 0);
});

test("oversized errors remain bounded, redacted JSON records", (context) => {
  const source = "test:bounded:credential";
  const credential = "bounded-log-fixture-credential";
  const messages: string[] = [];
  context.mock.method(console, "error", (message: string) => messages.push(message));
  setLogSecret(source, credential);
  try {
    for (const padding of ["x".repeat(10_000), "\u0000\n\"\\".repeat(3000)]) {
      const error = new Error(`${credential} ${padding}`);
      logError("test.bounded", error, { deliveryId: "fixture-delivery", attempt: 2 });
      const message = messages.pop()!;
      assert.ok(message.length <= 8192);
      const record = JSON.parse(message) as Record<string, unknown>;
      assert.equal(record.event, "test.bounded");
      assert.equal(record.deliveryId, "fixture-delivery");
      assert.equal(record.attempt, 2);
      assert.equal(record.name, "Error");
      assert.match(String(record.message), /^\[redacted\]/);
      assert.doesNotMatch(message, new RegExp(credential));
      assert.ok(String(record.message).length < error.message.length);
    }
  } finally {
    setLogSecret(source, null);
  }
});

test("credential redaction cannot rewrite JSON field syntax", (context) => {
  const source = "test:syntax:credential";
  const credential = '"message":"';
  const messages: string[] = [];
  context.mock.method(console, "error", (message: string) => messages.push(message));
  setLogSecret(source, credential);
  try {
    logError("test.syntax", new Error(credential), { deliveryId: "fixture-delivery" });
    const record = JSON.parse(messages.pop()!) as Record<string, unknown>;
    assert.equal(record.event, "test.syntax");
    assert.equal(record.deliveryId, "fixture-delivery");
    assert.equal(record.message, "[redacted]");
    assert.equal(String(record.stack).includes(credential), false);
  } finally {
    setLogSecret(source, null);
  }
});

test("multibyte logs stay under the UTF-8 byte limit", (context) => {
  const output = context.mock.method(console, "error", () => {});
  logError("delivery.failed", new Error("投递失败".repeat(1500)), { attempt: 1 });
  const [message] = output.mock.calls[0].arguments as [string];
  assert.equal(JSON.parse(message).event, "delivery.failed");
  assert.ok(Buffer.byteLength(message) <= 8192, `log record is ${Buffer.byteLength(message)} bytes`);
});

test("non-JSON error codes do not interrupt failure logging", (context) => {
  const output = context.mock.method(console, "error", () => {});
  const circular: { cause?: unknown } = {};
  circular.cause = circular;
  for (const code of [17n, circular]) {
    logError("scheduler.delivery.failed", Object.assign(new Error("storage unavailable"), { code }));
    const [message] = output.mock.calls.at(-1)!.arguments as [string];
    const record = JSON.parse(message);
    assert.equal(record.message, "storage unavailable");
    assert.equal(record.code, typeof code === "bigint" ? "17" : undefined);
  }
});

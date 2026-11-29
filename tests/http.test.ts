import assert from "node:assert/strict";
import { test } from "node:test";
import { apiRoute, HttpError, jsonErrorFrom, MAX_REQUEST_BYTES, requestBody, requireSameOriginMutation } from "../lib/http";
import { redactSecrets } from "../lib/errors";

function jsonRequest(body: string, headers: Record<string, string> = {}) {
  return new Request("http://localhost:3000/api/tasks", { method: "POST", headers: { host: "localhost:3000", "content-type": "application/json", ...headers }, body });
}

test("bounded JSON parser accepts a small document and rejects invalid JSON", async () => {
  const request = jsonRequest('{"name":"Reminder"}');
  assert.deepEqual(await requestBody(request), { name: "Reminder" });
  assert.equal(request.body?.locked, false);
  assert.deepEqual(await requestBody(jsonRequest("\uFEFF{\"name\":\"Reminder\"}")), { name: "Reminder" });
  await assert.rejects(requestBody(jsonRequest("not json")), (error) => error instanceof HttpError && error.status === 400);
});

test("JSON parsing rejects invalid UTF-8 instead of silently changing document content", async () => {
  const encoder = new TextEncoder();
  const body = new Uint8Array([...encoder.encode('{"name":"'), 0xff, ...encoder.encode('"}')]);
  const request = new Request("http://localhost:3000/api/tasks", {
    method: "POST", headers: { "content-type": "application/json" }, body,
  });
  await assert.rejects(requestBody(request), (error) => error instanceof HttpError && error.status === 400);
});

test("body limit is enforced on both declared length and actual streamed bytes", async () => {
  await assert.rejects(requestBody(jsonRequest("{}", { "content-length": String(MAX_REQUEST_BYTES + 1) })), (error) => error instanceof HttpError && error.status === 413);
  await assert.rejects(requestBody(jsonRequest(JSON.stringify({ text: "x".repeat(MAX_REQUEST_BYTES) }))), (error) => error instanceof HttpError && error.status === 413);
});

test("a failed stream cancellation preserves the confirmed body overflow status", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(MAX_REQUEST_BYTES + 1)); },
    cancel() { cancelled = true; throw new Error("request disconnected during cancellation"); },
  });
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half" };
  await assert.rejects(requestBody(new Request("http://localhost:3000/api/tasks", init)), (error) => error instanceof HttpError && error.status === 413);
  assert.equal(cancelled, true);
});

test("a stalled stream cancellation cannot delay a confirmed 413 response", async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array(MAX_REQUEST_BYTES + 1)); },
    cancel() { cancelled = true; return new Promise<void>(() => {}); },
  });
  const init: RequestInit & { duplex: "half" } = { method: "POST", body, duplex: "half" };
  const request = new Request("http://localhost:3000/api/tasks", init);
  const handler = apiRoute(async (request: Request) => {
    await requestBody(request);
    return Response.json({ ok: true });
  });
  const response = await Promise.race([
    handler(request),
    new Promise<null>((resolve) => setImmediate(() => resolve(null))),
  ]);
  assert.ok(response, "the overflow response must not wait for underlying cancellation");
  assert.equal(response.status, 413);
  assert.equal((await response.json()).errorKey, "errors.requestTooLarge");
  assert.equal(cancelled, true);
  assert.equal(request.body?.locked, false);
});

test("mutations reject oversized bodies, cross-origin requests and non-JSON forms", () => {
  assert.equal(requireSameOriginMutation(jsonRequest("{}", { "content-length": String(MAX_REQUEST_BYTES + 1) }))?.status, 413);
  assert.equal(requireSameOriginMutation(jsonRequest("{}", { origin: "https://evil.example" }))?.status, 403);
  assert.equal(requireSameOriginMutation(jsonRequest("{}", { "sec-fetch-site": "same-site" }))?.status, 403);
  assert.equal(requireSameOriginMutation(jsonRequest("{}", { "content-type": "text/plain" }))?.status, 415);
  assert.equal(requireSameOriginMutation(jsonRequest("{}", { "content-type": "application/jsonp" }))?.status, 415);
  assert.equal(requireSameOriginMutation(jsonRequest("{}", { origin: "http://localhost:3000", "sec-fetch-site": "same-origin" })), null);
});

test("same-origin checks include the scheme and require a serialized HTTP origin", () => {
  for (const origin of [
    "https://localhost:3000",
    "ftp://localhost:3000",
    "http://user:password@localhost:3000",
    "http://localhost:3000/untrusted-path",
  ]) {
    assert.equal(requireSameOriginMutation(jsonRequest("{}", { origin }))?.status, 403, origin);
  }
  assert.equal(requireSameOriginMutation(new Request("https://localhost:3000/api/tasks", {
    method: "POST", headers: { host: "localhost:3000", "content-type": "application/json", origin: "https://localhost:3000" }, body: "{}",
  })), null);
});

test("same-origin browser requests accept equivalent Host casing and default ports", () => {
  for (const [origin, host] of [["http://rubidium.example", "Rubidium.Example:80"], ["https://rubidium.example", "rubidium.example:443"], ["https://rubidium.example:8443", "RUBIDIUM.example:8443"]]) {
    const check = (authority: string) => requireSameOriginMutation(new Request(`${origin}/api/tasks`, {
      method: "POST", headers: { origin, host: authority, "content-type": "application/json" }, body: "{}",
    }));
    assert.equal(check(host), null);
    assert.equal(check("rubidium.example:444")?.status, 403);
  }
});

test("unexpected backend failures map to 500 without exposing their message", async () => {
  const response = jsonErrorFrom(new Error("SQLITE_READONLY: sensitive path"));
  assert.equal(response.status, 500);
  assert.doesNotMatch(JSON.stringify(await response.json()), /SQLITE|sensitive/);
});

test("the API boundary converts authentication or storage failures into sanitized JSON", async () => {
  const handler = apiRoute(async () => { throw new Error("SQLITE_IOERR: /private/data/barker.sqlite"); });
  const response = await handler();
  assert.equal(response.status, 500);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), { error: "服务暂时无法完成请求，请稍后重试", errorKey: "common.operationFailed" });
});

test("literal and encoded secrets are redacted without rescanning replacement markers", () => {
  assert.equal(redactSecrets("key=?a.b and %3Fa.b or redact", ["?a.b", "redact"]), "key=[redacted] and [redacted] or [redacted]");
});

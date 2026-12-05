import { NextResponse } from "next/server";
import { z } from "zod";
import { changePassword, createApiToken, createSessionToken, loginClientKey, loginRetryAfter, requestHasBrowserSession, requestUsesHttps, setSessionCookie } from "@/lib/auth";
import { revokeCredential, securityState, transaction } from "@/lib/db";
import { DomainError } from "@/lib/errors";
import { MIN_PASSWORD_LENGTH } from "@/lib/password-policy";
import { apiRoute, jsonError, requestBody, requireSameOriginMutation, validationMessage } from "@/lib/http";

export const runtime = "nodejs";
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("password"), current: z.string().max(300), next: z.string().min(MIN_PASSWORD_LENGTH, `新访问密码至少需要 ${MIN_PASSWORD_LENGTH} 个字符`).max(300) }),
  z.object({ action: z.literal("token"), name: z.string().trim().min(1).max(80), scope: z.enum(["read", "write"]), days: z.number().int().min(0).max(365) }),
  z.object({ action: z.literal("revoke"), id: z.string().max(100), kind: z.enum(["session", "token"]) }),
]);

export const GET = apiRoute(async (request: Request) => {
  if (!requestHasBrowserSession(request)) return jsonError("请使用浏览器会话管理访问权限", 401);
  const pageValue = new URL(request.url).searchParams.get("page") ?? "1";
  const page = Number(pageValue);
  if (!/^\d+$/.test(pageValue) || !Number.isSafeInteger(page) || page < 1 || page > 1_000_000) return jsonError("无效的分页参数", 400);
  return NextResponse.json(securityState(page));
});

export const POST = apiRoute(async (request: Request) => {
  if (!requestHasBrowserSession(request)) return jsonError("请使用浏览器会话管理访问权限", 401);
  const blocked = requireSameOriginMutation(request);
  if (blocked) return blocked;
  const result = schema.safeParse(await requestBody(request));
  if (!result.success) return jsonError(validationMessage(result.error), 400);
  const data = result.data;
  return transaction(() => {
    if (!requestHasBrowserSession(request)) return jsonError("请使用浏览器会话管理访问权限", 401);
    if (data.action === "password") {
      const { key: clientKey, cookie: limiterCookie } = loginClientKey(request);
      try {
        changePassword(data.current, data.next, clientKey);
      } catch (error) {
        if (!(error instanceof DomainError) || (error.status !== 403 && error.status !== 429)) throw error;
        const response = jsonError(error.message, error.status, error.localized);
        if (error.status === 429) response.headers.set("retry-after", String(loginRetryAfter(clientKey)));
        if (limiterCookie) response.headers.append("set-cookie", limiterCookie);
        return response;
      }
      const response = NextResponse.json({ saved: true });
      response.headers.set("set-cookie", setSessionCookie(createSessionToken(), requestUsesHttps(request)));
      if (limiterCookie) response.headers.append("set-cookie", limiterCookie);
      return response;
    }
    if (data.action === "token") return NextResponse.json({ token: createApiToken(data.name, data.scope, data.days) });
    revokeCredential(data.id, data.kind);
    return NextResponse.json({ revoked: true });
  });
});

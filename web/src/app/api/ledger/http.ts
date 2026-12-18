import { NextResponse } from "next/server";
import { LedgerHttpError } from "@/services/ledger";

/** 跟其他 API 一樣，JSON 明確標 utf-8，中文分類才不會亂碼。 */
export function jsonUtf8(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

export function ledgerFail(e: unknown, fallback: string) {
  if (e instanceof LedgerHttpError) return jsonUtf8({ error: e.message }, e.status);
  console.error(e);
  return jsonUtf8({ error: e instanceof Error ? e.message : fallback }, 500);
}

export async function readBody(req: Request): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new LedgerHttpError(400, "JSON 格式不正確");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new LedgerHttpError(400, "JSON 格式不正確");
  }
  return body as Record<string, unknown>;
}

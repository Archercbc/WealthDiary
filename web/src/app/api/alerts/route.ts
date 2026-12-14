import { NextResponse } from "next/server";
import { createAlertRule, listAlertRules, setAlertRuleEnabled, deleteAlertRule } from "@/services/alerts";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rules = await listAlertRules();
    return NextResponse.json({ rules });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "讀取失敗" }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const rule = await createAlertRule({
      rule_type: body.rule_type,
      security_id: body.security_id || null,
      params: body.params ?? {},
    });
    return NextResponse.json({ ok: true, rule });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "新增失敗" }, { status: 400 });
  }
}

export async function PATCH(req: Request) {
  try {
    const body = await req.json();
    if (body.delete && body.id) {
      await deleteAlertRule(String(body.id));
      return NextResponse.json({ ok: true });
    }
    await setAlertRuleEnabled(String(body.id), Boolean(body.enabled));
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "更新失敗" }, { status: 400 });
  }
}

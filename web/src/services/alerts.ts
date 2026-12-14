import { getDb } from "@/lib/db";
import { formatIsoDate } from "@/lib/dates";
import { toNumber } from "@/lib/money";

export type AlertRuleType = "ma_cross" | "price" | "dca" | "stale_price";

export type AlertRule = {
  id: string;
  rule_type: AlertRuleType;
  security_id: string | null;
  symbol: string | null;
  security_name: string | null;
  params: Record<string, unknown>;
  enabled: boolean;
};

export type AlertEvent = {
  id: string;
  rule_id: string;
  occurred_on: Date;
  triggered_symbol: string;
  title: string;
  message: string;
  read_at: Date | null;
  created_at: Date;
};

export type CreateAlertRuleInput = {
  rule_type: AlertRuleType;
  security_id?: string | null;
  params?: Record<string, unknown>;
};

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

export async function listAlertRules(): Promise<AlertRule[]> {
  const sql = getDb();
  const rows = await sql<
    {
      id: string;
      rule_type: AlertRuleType;
      security_id: string | null;
      symbol: string | null;
      security_name: string | null;
      params: Record<string, unknown> | string;
      enabled: boolean;
    }[]
  >`
    select r.id, r.rule_type, r.security_id, s.symbol, s.name as security_name, r.params, r.enabled
    from alert_rules r
    left join securities s on s.id = r.security_id
    order by r.created_at desc
  `;
  return rows.map((r) => ({
    ...r,
    params: typeof r.params === "string" ? JSON.parse(r.params) : r.params ?? {},
  }));
}

export async function createAlertRule(input: CreateAlertRuleInput): Promise<AlertRule> {
  const sql = getDb();
  const [row] = await sql<{ id: string }[]>`
    insert into alert_rules (rule_type, security_id, params, enabled)
    values (${input.rule_type}, ${input.security_id ?? null}, ${JSON.stringify(input.params ?? {})}::jsonb, true)
    returning id
  `;
  const rules = await listAlertRules();
  return rules.find((r) => r.id === row.id)!;
}

export async function setAlertRuleEnabled(id: string, enabled: boolean) {
  const sql = getDb();
  await sql`update alert_rules set enabled = ${enabled} where id = ${id}`;
}

export async function deleteAlertRule(id: string) {
  const sql = getDb();
  await sql`delete from alert_rules where id = ${id}`;
}

export async function listAlertEvents(limit = 50): Promise<AlertEvent[]> {
  const sql = getDb();
  return sql<AlertEvent[]>`
    select id, rule_id, occurred_on, triggered_symbol, title, message, read_at, created_at
    from alert_events
    order by created_at desc
    limit ${limit}
  `;
}

export async function countUnreadAlerts(): Promise<number> {
  const sql = getDb();
  const [row] = await sql<{ n: string }[]>`
    select count(*)::text as n from alert_events where read_at is null
  `;
  return Number(row?.n ?? 0);
}

export async function markAlertsRead(ids?: string[]) {
  const sql = getDb();
  if (ids && ids.length > 0) {
    await sql`update alert_events set read_at = now() where id = any(${ids}) and read_at is null`;
  } else {
    await sql`update alert_events set read_at = now() where read_at is null`;
  }
}

async function insertEvent(
  ruleId: string,
  occurredOn: string,
  symbol: string,
  title: string,
  message: string
) {
  const sql = getDb();
  await sql`
    insert into alert_events (rule_id, occurred_on, triggered_symbol, title, message)
    values (${ruleId}, ${occurredOn}, ${symbol}, ${title}, ${message})
    on conflict (rule_id, occurred_on, triggered_symbol) do nothing
  `;
}

type HoldingLite = { id: string; symbol: string; name: string | null };

async function listHeldSecurities(): Promise<HoldingLite[]> {
  const sql = getDb();
  const trades = await sql<{ security_id: string; side: string; quantity: string }[]>`
    select security_id, side, quantity from trades
    order by trade_date asc, created_at asc
  `;
  const qty = new Map<string, number>();
  for (const t of trades) {
    const q = toNumber(t.quantity);
    qty.set(t.security_id, (qty.get(t.security_id) ?? 0) + (t.side === "buy" ? q : -q));
  }
  const ids = [...qty.entries()].filter(([, n]) => n > 0.0001).map(([id]) => id);
  if (ids.length === 0) return [];
  return sql<HoldingLite[]>`
    select id, symbol, name from securities where id = any(${ids})
  `;
}

function ma(values: number[], period: number): number | null {
  if (values.length < period) return null;
  const slice = values.slice(-period);
  return slice.reduce((s, n) => s + n, 0) / period;
}

/** 收盤後掃描規則；同一規則同一標的同一天只寫一次 */
export async function evaluateAlerts(asOf = todayIso()): Promise<{ created: number; checked: number }> {
  const sql = getDb();
  const rules = await listAlertRules();
  const enabled = rules.filter((r) => r.enabled);
  const held = await listHeldSecurities();
  let createdBefore = 0;
  const [before] = await sql<{ n: string }[]>`select count(*)::text as n from alert_events`;
  createdBefore = Number(before?.n ?? 0);

  const allIds = [...new Set([
    ...held.map((h) => h.id),
    ...enabled.map((r) => r.security_id).filter((id): id is string => !!id),
  ])];

  const ohlcRows = allIds.length
    ? await sql<{ security_id: string; trade_date: Date; close: string }[]>`
        select security_id, trade_date, close
        from security_ohlc
        where security_id = any(${allIds}) and trade_date <= ${asOf}
        order by security_id, trade_date asc
      `
    : [];
  const closes = new Map<string, { date: string; close: number }[]>();
  for (const r of ohlcRows) {
    const list = closes.get(r.security_id) ?? [];
    list.push({ date: formatIsoDate(r.trade_date), close: toNumber(r.close) });
    closes.set(r.security_id, list);
  }

  const latestPrices = allIds.length
    ? await sql<{ security_id: string; price: string; price_date: Date }[]>`
        select distinct on (security_id) security_id, price, price_date
        from security_prices
        where security_id = any(${allIds})
        order by security_id, price_date desc, created_at desc
      `
    : [];
  const priceMap = new Map(latestPrices.map((p) => [p.security_id, { price: toNumber(p.price), date: formatIsoDate(p.price_date) }]));

  const asOfDate = new Date(`${asOf}T00:00:00Z`);
  const dayOfMonth = asOfDate.getUTCDate();

  for (const rule of enabled) {
    const targets = rule.security_id
      ? held.filter((h) => h.id === rule.security_id).length
        ? held.filter((h) => h.id === rule.security_id)
        : (await sql<HoldingLite[]>`select id, symbol, name from securities where id = ${rule.security_id}`)
      : held;

    if (rule.rule_type === "dca") {
      const day = Number(rule.params.day_of_month ?? 0);
      if (day > 0 && day === dayOfMonth) {
        const label = rule.symbol ? `${rule.symbol} ` : "";
        await insertEvent(
          rule.id,
          asOf,
          rule.symbol ?? "*",
          `定額扣款日`,
          `${label}每月 ${day} 日提醒（請確認扣款／買進）`
        );
      }
      continue;
    }

    if (rule.rule_type === "stale_price") {
      const days = Number(rule.params.days ?? 3);
      for (const t of targets) {
        const px = priceMap.get(t.id);
        if (!px) {
          await insertEvent(rule.id, asOf, t.symbol, `${t.symbol} 無股價`, `${t.name ?? t.symbol} 尚無收盤價`);
          continue;
        }
        const age = Math.floor((asOfDate.getTime() - new Date(`${px.date}T00:00:00Z`).getTime()) / 86400000);
        if (age >= days) {
          await insertEvent(
            rule.id,
            asOf,
            t.symbol,
            `${t.symbol} 股價過期`,
            `最近收盤 ${px.date}，已 ${age} 天未更新（門檻 ${days} 天）`
          );
        }
      }
      continue;
    }

    for (const t of targets) {
      const px = priceMap.get(t.id);
      const series = closes.get(t.id) ?? [];

      if (rule.rule_type === "price" && px) {
        const threshold = Number(rule.params.price);
        const op = String(rule.params.op ?? "lte");
        if (!Number.isFinite(threshold)) continue;
        const hit = op === "gte" ? px.price >= threshold : px.price <= threshold;
        if (hit) {
          await insertEvent(
            rule.id,
            asOf,
            t.symbol,
            `${t.symbol} 到價`,
            `現價 ${px.price} ${op === "gte" ? "≥" : "≤"} ${threshold}`
          );
        }
      }

      if (rule.rule_type === "ma_cross" && series.length >= 6) {
        const period = Number(rule.params.period ?? 5);
        const direction = String(rule.params.direction ?? "below");
        const prevCloses = series.slice(0, -1).map((c) => c.close);
        const todayCloses = series.map((c) => c.close);
        const prevMa = ma(prevCloses, period);
        const todayMa = ma(todayCloses, period);
        const prevClose = prevCloses[prevCloses.length - 1];
        const todayClose = todayCloses[todayCloses.length - 1];
        if (prevMa == null || todayMa == null) continue;
        const brokeBelow = prevClose >= prevMa && todayClose < todayMa;
        const brokeAbove = prevClose <= prevMa && todayClose > todayMa;
        const hit = direction === "above" ? brokeAbove : brokeBelow;
        if (hit) {
          await insertEvent(
            rule.id,
            asOf,
            t.symbol,
            `${t.symbol} ${direction === "above" ? "站上" : "跌破"} MA${period}`,
            `收 ${todayClose}，MA${period} ${todayMa.toFixed(2)}（相對前一日均線）`
          );
        }
      }
    }
  }

  const [after] = await sql<{ n: string }[]>`select count(*)::text as n from alert_events`;
  return { created: Number(after?.n ?? 0) - createdBefore, checked: enabled.length };
}

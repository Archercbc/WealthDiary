/** 快速記帳解析：純函式，瀏覽器與伺服器都能用，不要 import 伺服器模組。 */

export const EXPENSE_CATEGORIES = ["餐飲", "交通", "日常", "娛樂", "固定支出", "其他"] as const;
export const INCOME_CATEGORIES = ["薪資", "獎金", "其他收入"] as const;

export type ParsedQuickInput = {
  title: string | null;
  amount: number | null;
  direction: "expense" | "income";
  category: string;
  account_id: string | null;
  tags: string[];
};

type Keyword = { keyword: string; category: string };

// 愈長的詞在同一位置會優先（例如「星巴克」與「咖啡」）
const KEYWORDS: Keyword[] = [
  { keyword: "7-11", category: "餐飲" },
  { keyword: "全家", category: "餐飲" },
  { keyword: "早餐", category: "餐飲" },
  { keyword: "午餐", category: "餐飲" },
  { keyword: "晚餐", category: "餐飲" },
  { keyword: "便當", category: "餐飲" },
  { keyword: "咖啡", category: "餐飲" },
  { keyword: "星巴克", category: "餐飲" },
  { keyword: "飲料", category: "餐飲" },
  { keyword: "麥當勞", category: "餐飲" },
  { keyword: "捷運", category: "交通" },
  { keyword: "公車", category: "交通" },
  { keyword: "uber", category: "交通" },
  { keyword: "高鐵", category: "交通" },
  { keyword: "台鐵", category: "交通" },
  { keyword: "加油", category: "交通" },
  { keyword: "停車", category: "交通" },
  { keyword: "悠遊卡", category: "交通" },
  { keyword: "全聯", category: "日常" },
  { keyword: "家樂福", category: "日常" },
  { keyword: "衛生紙", category: "日常" },
  { keyword: "日用", category: "日常" },
  { keyword: "藥妝", category: "日常" },
  { keyword: "電影", category: "娛樂" },
  { keyword: "netflix", category: "娛樂" },
  { keyword: "遊戲", category: "娛樂" },
  { keyword: "ktv", category: "娛樂" },
  { keyword: "房租", category: "固定支出" },
  { keyword: "電信", category: "固定支出" },
  { keyword: "保險", category: "固定支出" },
  { keyword: "訂閱", category: "固定支出" },
  { keyword: "spotify", category: "固定支出" },
  { keyword: "薪水", category: "薪資" },
  { keyword: "薪資", category: "薪資" },
  { keyword: "獎金", category: "獎金" },
  { keyword: "其他收入", category: "其他收入" },
];

const INCOME_KEYWORDS = ["薪水", "薪資", "獎金", "其他收入"];

/** 依關鍵字猜分類；對不到就回「其他」。英文不分大小寫。 */
export function inferCategory(text: string): string {
  const hay = text.toLowerCase();
  let best: { index: number; length: number; category: string } | null = null;
  for (const { keyword, category } of KEYWORDS) {
    const index = hay.indexOf(keyword.toLowerCase());
    if (index < 0) continue;
    // 先出現的詞優先；同一位置取較長的詞
    if (!best || index < best.index || (index === best.index && keyword.length > best.length)) {
      best = { index, length: keyword.length, category };
    }
  }
  return best?.category ?? "其他";
}

type AccountHint = { id: string; name: string; pay_kind: string | null };

/**
 * 金額：最後一個「獨立數字」。
 * 允許千分位與小數；7-11 這種連字號編號不算金額。
 * 可選的前導 + 代表這筆是收入。
 */
const AMOUNT_RE = /(?<![\d.-])(\+)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(?![\d.-])/g;

function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function hasIncomeKeyword(text: string): boolean {
  const hay = text.toLowerCase();
  return INCOME_KEYWORDS.some((keyword) => hay.includes(keyword.toLowerCase()));
}

type AccountHit = { index: number; length: number; account_id: string | null };

/** 帳戶名稱（較長者優先）或「現金／刷卡／信用卡」對到帳戶，並從標題拿掉。 */
function matchAccount(text: string, accounts: AccountHint[]): AccountHit | null {
  const lower = text.toLowerCase();
  const hits: AccountHit[] = [];

  const named = accounts
    .map((account) => ({ account, name: account.name.trim() }))
    .filter((item) => item.name.length > 0)
    .sort((a, b) => b.name.length - a.name.length);

  for (const { account, name } of named) {
    const index = lower.indexOf(name.toLowerCase());
    if (index >= 0) hits.push({ index, length: name.length, account_id: account.id });
  }

  const keywords: { word: string; kind: string }[] = [
    { word: "信用卡", kind: "credit_card" },
    { word: "刷卡", kind: "credit_card" },
    { word: "現金", kind: "cash" },
  ];
  for (const { word, kind } of keywords) {
    const index = text.indexOf(word);
    if (index < 0) continue;
    const found = accounts.find((account) => account.pay_kind === kind);
    hits.push({ index, length: word.length, account_id: found?.id ?? null });
  }

  if (hits.length === 0) return null;
  hits.sort((a, b) => a.index - b.index || b.length - a.length);
  return hits[0];
}

function cut(text: string, index: number, length: number): string {
  return collapse(text.slice(0, index) + " " + text.slice(index + length));
}

/**
 * 快速輸入。
 * 例：「便當 110」「110 便當」「捷運30」「7-11 95」
 * 「#代墊 午餐 120」「+50000 薪水」「現金 晚餐 200」「刷卡 午餐 120」
 */
export function parseQuickInput(text: string, accounts: AccountHint[] = []): ParsedQuickInput {
  const tags: string[] = [];
  let rest = text.replace(/#([^\s#]+)/g, (_all, tag: string) => {
    const cleaned = String(tag).trim();
    if (cleaned && !tags.includes(cleaned)) tags.push(cleaned);
    return " ";
  });
  rest = collapse(rest);

  let direction: "expense" | "income" = "expense";
  if (rest.startsWith("+")) {
    direction = "income";
    rest = collapse(rest.slice(1));
  }

  const accountHit = matchAccount(rest, accounts);
  let account_id: string | null = null;
  if (accountHit) {
    account_id = accountHit.account_id;
    rest = cut(rest, accountHit.index, accountHit.length);
  }

  // 拿掉帳戶後，開頭的 + 仍然算收入，例如「現金 +200」
  if (rest.startsWith("+")) {
    direction = "income";
    rest = collapse(rest.slice(1));
  }
  if (hasIncomeKeyword(rest)) direction = "income";

  let amount: number | null = null;
  AMOUNT_RE.lastIndex = 0;
  let last: RegExpExecArray | null = null;
  for (let match = AMOUNT_RE.exec(rest); match; match = AMOUNT_RE.exec(rest)) {
    last = match;
  }
  if (last && last.index !== undefined) {
    if (last[1] === "+") direction = "income";
    const value = Number(last[2].replace(/,/g, ""));
    if (Number.isFinite(value)) {
      amount = value;
      rest = cut(rest, last.index, last[0].length);
    }
  }

  const title = rest.length > 0 ? rest : null;
  return {
    title,
    amount,
    direction,
    category: inferCategory(title ?? ""),
    account_id,
    tags,
  };
}

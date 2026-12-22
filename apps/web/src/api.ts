// Typen und Hilfen für die spliddy-API (/api/...). Geldbeträge kommen als Strings (Decimal).

export type Member = { id: string; name: string; color: string; user_id: string | null; archived: boolean; avatar?: string | null };
/** Bekannte Person aus gemeinsamen Gruppen; mit user_id wird beim Hinzufügen gleich das Konto verbunden. */
export type KnownPerson = { name: string; color: string; user_id: string | null; avatar: string | null; groups: number };
export type Currency = { code: string; rate: string };
export type Group = {
  id: string;
  name: string;
  emoji: string;
  color: string;
  currency: string;
  members: Member[];
  me: string | null;
  currencies: Currency[];
  invite_code?: string;
  my_balance?: string;
  total?: string;
  /** Persönlicher Anzeigezeitraum für die Ausgaben-Kachel */
  period?: "month" | "year" | "all";
};
export type Kind = "expense" | "income" | "transfer";
export type SplitMode = "equal" | "shares" | "percent" | "amounts";
export type Part = { member_id: string; paid: string; owed: string; weight: string | null };
export type Entry = {
  id: string;
  group_id: string;
  kind: Kind;
  title: string;
  emoji: string;
  category: string;
  amount: string;
  currency: string;
  rate: string;
  amount_group: string;
  date: string;
  split_mode: SplitMode;
  parts: Part[];
  notes: string | null;
  receipts: { id: string; content_type: string; size: number }[];
  created_at: string | null;
  updated_at: string | null;
  created_by: string | null;
  deleted_at: string | null;
  recurring_id: string | null;
  /** Nur lokal: noch nicht mit dem Server abgeglichen. */
  pending?: boolean;
};
export type EntryIn = {
  id?: string;
  kind: Kind;
  title: string;
  emoji?: string | null;
  category?: string | null;
  amount: string;
  currency?: string;
  rate?: string | null;
  date: string;
  split_mode: SplitMode;
  payers: { member_id: string; amount?: string | null }[];
  split: { member_id: string; weight: string }[];
  notes?: string | null;
};
export type Balances = {
  currency: string;
  total: string;
  balances: { member_id: string; balance: string; spent: string; paid: string }[];
  settlements: { from: string; to: string; amount: string }[];
};
export type Stats = {
  currency: string;
  total: string;
  by_category: { category: string; name: string; emoji: string; amount: string; count: number }[];
  by_month: { month: string; amount: string }[];
  by_member: { member_id: string; amount: string }[];
};
export type Category = { id: string; name: string; emoji: string };
export type Recurring = {
  id: string;
  template: Omit<EntryIn, "id" | "date">;
  frequency: "weekly" | "monthly" | "yearly";
  interval: number;
  start_date: string;
  next_date: string;
  end_date: string | null;
  active: boolean;
};
export type Activity = {
  action: string;
  at: string;
  user: string | null;
  entry_id: string;
  title: string;
  emoji: string;
  amount: string;
  currency: string;
  kind: Kind;
};
export type User = { id: string; name: string; avatar?: string | null; guest?: boolean };

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function api<T = unknown>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, ...rest } = init;
  const headers = new Headers(rest.headers);
  if (json !== undefined) headers.set("Content-Type", "application/json");
  let res: Response;
  try {
    res = await fetch(path, { credentials: "same-origin", ...rest, headers, body: json !== undefined ? JSON.stringify(json) : rest.body });
  } catch {
    throw new ApiError(0, "Keine Verbindung");
  }
  if (!res.ok) {
    let msg = res.statusText;
    try {
      const data = await res.json();
      msg = typeof data.detail === "string" ? data.detail : Array.isArray(data.detail) ? data.detail.map((d: { msg: string }) => d.msg).join(", ") : msg;
    } catch {
      /* kein JSON */
    }
    throw new ApiError(res.status, msg);
  }
  const type = res.headers.get("content-type") ?? "";
  return (type.includes("json") ? res.json() : res.blob()) as Promise<T>;
}

// --- Geld formatieren --------------------------------------------------------

const formatters = new Map<string, Intl.NumberFormat>();
export function money(value: number | string, currency = "EUR") {
  let f = formatters.get(currency);
  if (!f) {
    try {
      f = new Intl.NumberFormat("de-DE", { style: "currency", currency });
    } catch {
      f = new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    }
    formatters.set(currency, f);
  }
  return f.format(typeof value === "string" ? parseFloat(value) : value);
}
export const signedMoney = (v: number, currency = "EUR") => (v > 0.004 ? "+" : v < -0.004 ? "−" : "") + money(Math.abs(v), currency);
export const num = (v: string | number | null | undefined) => (v == null ? 0 : typeof v === "number" ? v : parseFloat(v) || 0);
/** "12,5" → "12.50" (für die API) */
export function parseAmount(text: string): number {
  const clean = text.replace(/\s/g, "").replace(/\.(?=\d{3}(\D|$))/g, "").replace(",", ".");
  const v = parseFloat(clean);
  return Number.isFinite(v) ? Math.round(v * 100) / 100 : 0;
}
export const toFixed2 = (v: number) => (Math.round(v * 100) / 100).toFixed(2);

export function symbol(currency: string) {
  try {
    return (
      new Intl.NumberFormat("de-DE", { style: "currency", currency, currencyDisplay: "narrowSymbol" })
        .formatToParts(0)
        .find((p) => p.type === "currency")?.value ?? currency
    );
  } catch {
    return currency;
  }
}

export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function dayLabel(iso: string) {
  const d = new Date(iso + "T12:00:00");
  const t = new Date();
  t.setHours(12, 0, 0, 0);
  const diff = Math.round((t.getTime() - d.getTime()) / 86400000);
  if (diff === 0) return "Heute";
  if (diff === 1) return "Gestern";
  const sameYear = d.getFullYear() === t.getFullYear();
  return d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long", ...(sameYear ? {} : { year: "numeric" }) });
}

export const monthLabel = (ym: string) =>
  new Date(ym + "-15T12:00:00").toLocaleDateString("de-DE", { month: "short", year: "2-digit" });

/** Wirkung eines Eintrags auf eine Person (Gruppenwährung). Positiv = bekommt Geld. */
export function effectFor(e: Entry, memberId: string | null): number {
  if (!memberId) return 0;
  const p = e.parts.find((x) => x.member_id === memberId);
  if (!p) return 0;
  const sign = e.kind === "income" ? -1 : 1;
  return sign * (num(p.paid) - num(p.owed)) * num(e.rate);
}

export const uuid = () =>
  crypto.randomUUID?.() ??
  "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (+c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (+c / 4)))).toString(16),
  );

export const memberMap = (g: Group) => Object.fromEntries(g.members.map((m) => [m.id, m]));

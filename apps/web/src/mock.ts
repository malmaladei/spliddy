// Platzhalterdaten, bis die API steht. Nichts hiervon wird gespeichert.
export type Person = { id: string; name: string; color: string };
export type Expense = {
  id: string;
  title: string;
  emoji: string;
  amount: number;
  paidBy: string;
  split: string[];
  date: string; // ISO
};
export type Group = {
  id: string;
  name: string;
  emoji: string;
  tint: string;
  currency: string;
  members: Person[];
  expenses: Expense[];
};

const du: Person = { id: "du", name: "Du", color: "#0f766e" };
const alex: Person = { id: "alex", name: "Alex", color: "#f59e0b" };
const kim: Person = { id: "kim", name: "Kim", color: "#8b5cf6" };
const jo: Person = { id: "jo", name: "Jo", color: "#ec4899" };

export const ME = "du";

export const groups: Group[] = [
  {
    id: "alltag",
    name: "Alltag",
    emoji: "🏡",
    tint: "#ccfbf1",
    currency: "EUR",
    members: [du, alex],
    expenses: [
      { id: "e1", title: "Wocheneinkauf", emoji: "🛒", amount: 86.4, paidBy: "du", split: ["du", "alex"], date: "2026-12-17" },
      { id: "e2", title: "Pizza am Freitag", emoji: "🍕", amount: 32.5, paidBy: "alex", split: ["du", "alex"], date: "2026-12-17" },
      { id: "e3", title: "Strom Dezember", emoji: "💡", amount: 74.0, paidBy: "du", split: ["du", "alex"], date: "2026-12-15" },
      { id: "e4", title: "Drogerie", emoji: "🧴", amount: 23.9, paidBy: "alex", split: ["du", "alex"], date: "2026-12-14" },
      { id: "e5", title: "Kinokarten", emoji: "🎬", amount: 27.0, paidBy: "alex", split: ["du", "alex"], date: "2026-12-12" },
      { id: "e6", title: "Weihnachtsbaum", emoji: "🎄", amount: 49.0, paidBy: "du", split: ["du", "alex"], date: "2026-12-10" },
      { id: "e7", title: "Wocheneinkauf", emoji: "🛒", amount: 64.15, paidBy: "alex", split: ["du", "alex"], date: "2026-12-09" },
    ],
  },
  {
    id: "gardasee",
    name: "Gardasee 2026",
    emoji: "⛵️",
    tint: "#dbeafe",
    currency: "EUR",
    members: [du, alex, kim, jo],
    expenses: [
      { id: "g1", title: "Ferienwohnung", emoji: "🏠", amount: 980, paidBy: "kim", split: ["du", "alex", "kim", "jo"], date: "2026-08-02" },
      { id: "g2", title: "Bootsverleih", emoji: "⛵️", amount: 160, paidBy: "du", split: ["du", "alex", "kim", "jo"], date: "2026-08-04" },
      { id: "g3", title: "Abendessen Malcesine", emoji: "🍝", amount: 142.6, paidBy: "jo", split: ["du", "alex", "kim", "jo"], date: "2026-08-04" },
      { id: "g4", title: "Tanken", emoji: "⛽️", amount: 78.3, paidBy: "alex", split: ["du", "alex"], date: "2026-08-01" },
    ],
  },
  {
    id: "wg",
    name: "Hochzeit Kim & Jo",
    emoji: "💍",
    tint: "#fce7f3",
    currency: "EUR",
    members: [du, alex, kim],
    expenses: [
      { id: "w1", title: "Geschenk", emoji: "🎁", amount: 150, paidBy: "alex", split: ["du", "alex", "kim"], date: "2026-06-20" },
    ],
  },
];

export const findGroup = (id?: string) => groups.find((g) => g.id === id);
export const person = (g: Group, id: string) => g.members.find((m) => m.id === id)!;

export const total = (g: Group) => g.expenses.reduce((s, e) => s + e.amount, 0);

/** Saldo je Person: positiv = bekommt Geld zurück. */
export function balances(g: Group): Record<string, number> {
  const b: Record<string, number> = Object.fromEntries(g.members.map((m) => [m.id, 0]));
  for (const e of g.expenses) {
    b[e.paidBy] += e.amount;
    const share = e.amount / e.split.length;
    for (const p of e.split) b[p] -= share;
  }
  return b;
}

/** Einfache Ausgleichsvorschläge: größter Schuldner zahlt an größten Gläubiger. */
export function settlements(g: Group) {
  const b = balances(g);
  const debtors = Object.entries(b).filter(([, v]) => v < -0.005).map(([id, v]) => ({ id, v: -v })).sort((a, z) => z.v - a.v);
  const creditors = Object.entries(b).filter(([, v]) => v > 0.005).map(([id, v]) => ({ id, v })).sort((a, z) => z.v - a.v);
  const out: { from: string; to: string; amount: number }[] = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amt = Math.min(debtors[i].v, creditors[j].v);
    out.push({ from: debtors[i].id, to: creditors[j].id, amount: amt });
    debtors[i].v -= amt;
    creditors[j].v -= amt;
    if (debtors[i].v < 0.005) i++;
    if (creditors[j].v < 0.005) j++;
  }
  return out;
}

const fmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
export const eur = (n: number) => fmt.format(n);

export function dayLabel(iso: string) {
  const d = new Date(iso + "T12:00:00");
  const today = new Date(); today.setHours(12, 0, 0, 0);
  const diff = Math.round((today.getTime() - d.getTime()) / 86400000);
  if (diff === 0) return "Heute";
  if (diff === 1) return "Gestern";
  return d.toLocaleDateString("de-DE", { weekday: "long", day: "numeric", month: "long" });
}

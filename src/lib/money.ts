export type Cur = "ARS" | "USD";

export function fmt(ars: number, view: Cur, rate: number): string {
  const v = view === "USD" ? ars / rate : ars;
  const s = Math.round(Math.abs(v)).toLocaleString("es-AR");
  return `${v < 0 ? "−" : ""}${view === "USD" ? "US$ " : "$ "}${s}`;
}

export function fmtIn(amount: number, cur: Cur): string {
  return `${cur === "USD" ? "US$ " : "$ "}${Math.round(amount).toLocaleString("es-AR")}`;
}

export const ym = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export function monthsBetween(a: string, b: string): number {
  const [y1, m1] = a.split("-").map(Number);
  const [y2, m2] = b.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
}

export function shortDate(d: Date | string | null | undefined): string {
  if (!d) return "—";
  return new Date(d).toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "UTC" });
}

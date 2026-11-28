export const RATE_TYPES = {
  blue: "Blue",
  bolsa: "MEP",
  oficial: "Oficial",
  tarjeta: "Tarjeta",
} as const;
export type RateType = keyof typeof RATE_TYPES;
export const isRateType = (k: string): k is RateType => k in RATE_TYPES;

export type Rates = { values: Record<RateType, number>; updatedAt: string; live: boolean };

/** Respaldo si dolarapi.com no responde (venta al 28/11/2026). */
const FALLBACK: Rates = {
  values: { blue: 1695, bolsa: 1661.9, oficial: 1625, tarjeta: 2112.5 },
  updatedAt: "2026-11-28T12:00:00.000Z",
  live: false,
};

type ApiRow = { casa: string; venta: number; fechaActualizacion: string };

/** Cotizaciones de venta. Se cachean 10 minutos en el servidor. */
export async function getRates(): Promise<Rates> {
  try {
    const res = await fetch("https://dolarapi.com/v1/dolares", { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error(String(res.status));
    const rows = (await res.json()) as ApiRow[];
    const values = { ...FALLBACK.values };
    let updatedAt = FALLBACK.updatedAt;
    for (const r of rows) {
      if (isRateType(r.casa) && typeof r.venta === "number") {
        values[r.casa] = r.venta;
        if (r.casa === "blue") updatedAt = r.fechaActualizacion;
      }
    }
    return { values, updatedAt, live: true };
  } catch {
    return FALLBACK;
  }
}

let cache: { at: number; data: Rates } | null = null;
/** Igual que getRates pero con caché en memoria de 10 minutos. */
export async function getRatesCached(): Promise<Rates> {
  if (cache && Date.now() - cache.at < 600_000) return cache.data;
  const data = await getRates();
  if (data.live) cache = { at: Date.now(), data };
  return data;
}

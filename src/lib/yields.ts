/**
 * Tasas del día para el planificador, desde ArgentinaDatos (api.argentinadatos.com):
 * cauciones en pesos, FCI money market (CNV / ComparaTasas) y plazo fijo por banco.
 * Todo en TNA %. Caché en memoria de 1 hora.
 */

const BASE = "https://api.argentinadatos.com/v1/finanzas";

import { getUsdYields, type UsdYields } from "./yields-usd.js";

export type Wallet = { entidad: string; moneda: string; tna: number; fecha: string };

export type Yields = {
  usd: UsdYields;
  /** Billeteras: rendimiento anual de USDC/USDT (cripto) y de pesos */
  billeteras: { usd: Wallet[]; ars: Wallet[] };
  updatedAt: string;
  cauciones: { plazo: number; tna: number; fecha: string }[];
  fci: { nombre: string; administradora: string; tna: number; liquidacionDias: number }[];
  plazoFijo: { entidad: string; tna: number }[];
  errors: string[];
};

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(12_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return (await r.json()) as T;
}

type CaucionRow = { plazo: number; tasaActual: number; fechaOperacion: string };
type PfRow = { entidad: string; tnaClientes: number; tnaNoClientes: number };
type FciResp = {
  fondos: {
    nombre: string; administradora: string; tipoRenta: string; moneda: string; plazoLiquidacionDias: number;
    rendimientos?: { tnaEstimada?: number };
  }[];
};

let cache: { at: number; data: Yields } | null = null;

export async function getYields(): Promise<Yields> {
  if (cache && Date.now() - cache.at < 3600_000) return cache.data;
  const errors: string[] = [];
  const [cau, pf, fci] = await Promise.allSettled([
    get<CaucionRow[]>("/cauciones/ars"),
    get<PfRow[]>("/tasas/plazoFijo"),
    get<FciResp>("/fci/comparatasas"),
  ]);

  // Cauciones: tasaActual viene en % (ej. 19). Nos quedamos con la última fecha y un dato por plazo.
  let cauciones: Yields["cauciones"] = [];
  if (cau.status === "fulfilled") {
    const last = cau.value.reduce((m, r) => (r.fechaOperacion > m ? r.fechaOperacion : m), "");
    const byPlazo = new Map<number, Yields["cauciones"][number]>();
    for (const r of cau.value)
      if (r.fechaOperacion === last && r.tasaActual > 0 && !byPlazo.has(r.plazo)) byPlazo.set(r.plazo, { plazo: r.plazo, tna: r.tasaActual, fecha: r.fechaOperacion });
    cauciones = [...byPlazo.values()].sort((a, b) => a.plazo - b.plazo);
  } else errors.push("cauciones");

  // Plazo fijo: tnaClientes viene como fracción (0.1925 = 19,25%).
  let plazoFijo: Yields["plazoFijo"] = [];
  if (pf.status === "fulfilled") {
    plazoFijo = pf.value
      .map((b) => ({ entidad: b.entidad, tna: Math.max(b.tnaClientes || 0, b.tnaNoClientes || 0) * 100 }))
      .filter((b) => b.tna > 0)
      .sort((a, b) => b.tna - a.tna)
      .slice(0, 8);
  } else errors.push("plazoFijo");

  // FCI money market en pesos con rescate inmediato o a 1 día. tnaEstimada viene en %.
  let fciList: Yields["fci"] = [];
  if (fci.status === "fulfilled") {
    const mm = fci.value.fondos
      .filter((f) => /dinero/i.test(f.tipoRenta) && /peso/i.test(f.moneda) && (f.rendimientos?.tnaEstimada ?? 0) > 0 && f.plazoLiquidacionDias <= 1)
      .map((f) => ({ nombre: f.nombre, administradora: f.administradora, tna: f.rendimientos!.tnaEstimada!, liquidacionDias: f.plazoLiquidacionDias }))
      .filter((f) => f.tna < 200); // descarta datos raros
    mm.sort((a, b) => b.tna - a.tna);
    const iol = mm.filter((f) => /iol|invertironline/i.test(`${f.nombre} ${f.administradora}`));
    fciList = [...mm.slice(0, 6), ...iol.filter((f) => !mm.slice(0, 6).includes(f))];
  } else errors.push("fci");

  const billeteras = await getWallets().catch(() => ({ usd: [], ars: [] }));
  const usd = await getUsdYields(fci.status === "fulfilled" ? fci.value.fondos : null).catch(() => ({ cauciones: [], fci: [], cuentas: [] }));
  const data: Yields = { updatedAt: new Date().toISOString(), cauciones, fci: fciList, plazoFijo, errors, usd, billeteras };
  if (errors.length < 3) cache = { at: Date.now(), data };
  return data;
}

const NAMES: Record<string, string> = {
  lemoncash: "Lemon", belo: "Belo", ripio: "Ripio", fiwind: "Fiwind", letsbit: "Let'sBit", nexo: "Nexo", satoshitango: "SatoshiTango",
  lucamoney: "Luca", vesseo: "Vesseo", lunefi: "Lunefi", berry: "Berry", buenbit: "Buenbit", decrypto: "Decrypto", astropay: "AstroPay", prex: "Prex",
};

/** Rendimientos de billeteras (ArgentinaDatos /rendimientos): apy en % por moneda. */
async function getWallets(): Promise<Yields["billeteras"]> {
  const rows = await get<{ entidad: string; rendimientos: { moneda: string; apy: number; fecha: string }[] }[]>("/rendimientos");
  const usd: Wallet[] = [];
  const ars: Wallet[] = [];
  for (const r of rows) {
    const name = NAMES[r.entidad] ?? r.entidad.charAt(0).toUpperCase() + r.entidad.slice(1);
    for (const x of r.rendimientos ?? []) {
      if (!(x.apy > 0) || x.apy > 60) continue;
      if (/^(USDC|USDT|DAI)$/.test(x.moneda)) usd.push({ entidad: name, moneda: x.moneda, tna: x.apy, fecha: x.fecha });
      else if (x.moneda === "ARS") ars.push({ entidad: name, moneda: "ARS", tna: x.apy, fecha: x.fecha });
    }
  }
  usd.sort((a, b) => b.tna - a.tna);
  ars.sort((a, b) => b.tna - a.tna);
  return { usd, ars };
}

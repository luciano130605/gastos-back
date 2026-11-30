/** Tasas en dólares para el planificador (ArgentinaDatos). TNA en %. */
const BASE = "https://api.argentinadatos.com/v1/finanzas";

export type UsdYields = {
  cauciones: { plazo: number; tna: number; fecha: string }[];
  fci: { nombre: string; administradora: string; tna: number; liquidacionDias: number }[];
  cuentas: { entidad: string; tna: number; tope: number }[];
};

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`${BASE}${path}`, { signal: AbortSignal.timeout(12_000), headers: { accept: "application/json" } });
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return (await r.json()) as T;
}

type CaucionRow = { plazo: number; tasaActual: number; fechaOperacion: string };
type Fondo = { nombre: string; administradora: string; tipoRenta: string; moneda: string; plazoLiquidacionDias: number; rendimientos?: { tnaEstimada?: number } };

export async function getUsdYields(fondos: Fondo[] | null): Promise<UsdYields> {
  const [cau, cuentas] = await Promise.allSettled([
    get<CaucionRow[]>("/cauciones/usd"),
    get<{ entidad: string; tasa: number; tope: number }[]>("/cuentas-remuneradas-usd"),
  ]);
  let cauciones: UsdYields["cauciones"] = [];
  if (cau.status === "fulfilled") {
    const last = cau.value.reduce((m, r) => (r.fechaOperacion > m ? r.fechaOperacion : m), "");
    const seen = new Map<number, UsdYields["cauciones"][number]>();
    for (const r of cau.value) if (r.fechaOperacion === last && r.tasaActual > 0 && !seen.has(r.plazo)) seen.set(r.plazo, { plazo: r.plazo, tna: r.tasaActual, fecha: r.fechaOperacion });
    cauciones = [...seen.values()].sort((a, b) => a.plazo - b.plazo);
  }
  const fci = (fondos ?? [])
    .filter((f) => /dinero/i.test(f.tipoRenta) && /d[oó]lar/i.test(f.moneda) && (f.rendimientos?.tnaEstimada ?? 0) > 0 && f.plazoLiquidacionDias <= 1)
    .map((f) => ({ nombre: f.nombre, administradora: f.administradora, tna: f.rendimientos!.tnaEstimada!, liquidacionDias: f.plazoLiquidacionDias }))
    .filter((f) => f.tna < 30)
    .sort((a, b) => b.tna - a.tna)
    .slice(0, 5);
  // tasa viene como fracción (0.02 = 2%)
  const cuentasList = cuentas.status === "fulfilled"
    ? cuentas.value.map((c) => ({ entidad: c.entidad, tna: (c.tasa < 1 ? c.tasa * 100 : c.tasa), tope: c.tope })).filter((c) => c.tna > 0).sort((a, b) => b.tna - a.tna)
    : [];
  return { cauciones, fci, cuentas: cuentasList };
}

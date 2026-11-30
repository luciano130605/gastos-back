import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { IolLink } from "../models/index.js";
import { requireAuth } from "../lib/auth.js";
import { decrypt, encrypt } from "../lib/crypto.js";
import { HttpError, bad, h } from "../lib/http.js";

/**
 * IOL en modo lectura. La contraseña se usa una sola vez para pedir el token y NO se guarda:
 * guardamos el refresh token cifrado (AES-256-GCM). Solo se consultan saldos y portafolio,
 * no hay ningún endpoint que opere.
 */
export const iol = Router();
iol.use(requireAuth);

const IOL = "https://api.invertironline.com";
type TokenResp = { access_token: string; refresh_token: string; expires_in?: number; ".refreshexpires"?: string };

async function token(body: Record<string, string>): Promise<TokenResp> {
  const r = await fetch(`${IOL}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(body),
    signal: AbortSignal.timeout(15_000),
  });
  if (r.status === 400 || r.status === 401) throw new HttpError(400, "IOL rechazó el usuario o la contraseña");
  if (!r.ok) throw new HttpError(502, `IOL no respondió (${r.status})`);
  return (await r.json()) as TokenResp;
}

async function getJson<T>(path: string, access: string): Promise<T> {
  const r = await fetch(`${IOL}${path}`, { headers: { Authorization: `Bearer ${access}` }, signal: AbortSignal.timeout(15_000) });
  if (!r.ok) throw new HttpError(502, `IOL no respondió (${r.status})`);
  return (await r.json()) as T;
}

/** Access token fresco a partir del refresh token guardado (y lo rota). */
async function accessFor(userId: unknown) {
  const link = await IolLink.findOne({ user: userId });
  if (!link) throw new HttpError(404, "No conectaste IOL");
  let t: TokenResp;
  try {
    t = await token({ grant_type: "refresh_token", refresh_token: decrypt(link.refreshEnc) });
  } catch {
    await link.deleteOne();
    throw new HttpError(409, "La conexión con IOL venció. Volvé a conectarla.");
  }
  link.refreshEnc = encrypt(t.refresh_token);
  if (t[".refreshexpires"]) link.refreshExpires = new Date(t[".refreshexpires"]);
  await link.save();
  return t.access_token;
}

const mask = (u: string) => (u.length <= 3 ? "***" : `${u.slice(0, 2)}***${u.slice(-1)}`);

iol.get(
  "/",
  h(async (req, res) => {
    const link = await IolLink.findOne({ user: req.user!._id }).lean();
    res.json(link ? { connected: true, username: mask(link.username), since: link.createdAt.toISOString() } : { connected: false });
  }),
);

iol.post(
  "/connect",
  rateLimit({ windowMs: 15 * 60_000, limit: 5, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiados intentos, esperá unos minutos" } }),
  h(async (req, res) => {
    const { username, password } = z.object({ username: z.string().trim().min(1, "Poné tu usuario de IOL"), password: z.string().min(1, "Poné tu contraseña") }).parse(req.body);
    const t = await token({ grant_type: "password", username, password });
    if (!t.refresh_token) throw bad("IOL no devolvió un token");
    await IolLink.findOneAndUpdate(
      { user: req.user!._id },
      { username, refreshEnc: encrypt(t.refresh_token), refreshExpires: t[".refreshexpires"] ? new Date(t[".refreshexpires"]) : undefined },
      { upsert: true },
    );
    res.json({ connected: true, username: mask(username) });
  }),
);

iol.delete(
  "/",
  h(async (req, res) => {
    await IolLink.deleteOne({ user: req.user!._id });
    res.json({ ok: true });
  }),
);

type Cuenta = { tipo: string; moneda: string; disponible: number; saldo: number; titulosValorizados: number; total: number };
type Activo = { cantidad: number; valorizado: number; gananciaPorcentaje?: number; titulo: { simbolo: string; descripcion: string; tipo: string; moneda: string } };

/** Saldos y tenencias de la cuenta IOL del usuario. */
iol.get(
  "/summary",
  h(async (req, res) => {
    const access = await accessFor(req.user!._id);
    const [estado, porta] = await Promise.all([
      getJson<{ cuentas: Cuenta[] }>("/api/v2/estadocuenta", access),
      getJson<{ activos: Activo[] }>("/api/v2/portafolio/argentina", access).catch(() => ({ activos: [] as Activo[] })),
    ]);
    const cur = (m: string) => (/dolar/i.test(m) ? "USD" : "ARS");
    res.json({
      updatedAt: new Date().toISOString(),
      cuentas: (estado.cuentas ?? [])
        .filter((c) => c.total || c.disponible)
        .map((c) => ({ tipo: c.tipo, moneda: cur(c.moneda), disponible: c.disponible, titulos: c.titulosValorizados, total: c.total })),
      activos: (porta.activos ?? []).map((a) => ({
        simbolo: a.titulo.simbolo, descripcion: a.titulo.descripcion, tipo: a.titulo.tipo, moneda: cur(a.titulo.moneda),
        cantidad: a.cantidad, valorizado: a.valorizado, ganancia: a.gananciaPorcentaje ?? null,
      })),
    });
  }),
);

/* ---------- tasas de IOL para el planificador ---------- */

type Row = Record<string, unknown>;
const num = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(",", ".")) : NaN);
const rateCache = new Map<string, { at: number; data: unknown }>();

/** Plazo en días a partir de los campos que trae IOL (plazo, simbolo "CAUCION 7 DIAS", descripción…). */
function plazoOf(r: Row) {
  const direct = num(r.plazo ?? r.plazoDias ?? r.dias);
  if (direct > 0) return direct;
  const m = String(r.simbolo ?? r.descripcion ?? "").match(/(\d{1,3})\s*d/i);
  return m ? Number(m[1]) : NaN;
}

/**
 * Tasas desde la cuenta IOL del usuario: cauciones (colocadoras) y FCI de liquidez.
 * Se arma a la defensiva porque la API de IOL no documenta todos los campos.
 * Comisión de caución colocadora en IOL: hasta 1,8% anual en pesos y 0,4% en dólares (tarifario público).
 */
iol.get(
  "/rates",
  h(async (req, res) => {
    const key = String(req.user!._id);
    const hit = rateCache.get(key);
    if (hit && Date.now() - hit.at < 15 * 60_000) return res.json(hit.data);
    const access = await accessFor(req.user!._id);

    const cauciones: { plazo: number; tna: number; moneda: "ARS" | "USD"; neta: number }[] = [];
    try {
      const r = await getJson<{ titulos?: Row[] }>("/api/v2/Cotizaciones/cauciones/argentina/Todas", access);
      for (const t of r.titulos ?? []) {
        const plazo = plazoOf(t);
        const tna = num(t.ultimoPrecio ?? t.tasa ?? t.ultimaTasa ?? t.tasaTomadora);
        if (!(plazo > 0) || !(tna > 0) || tna > 500) continue;
        const moneda = /dolar|usd|u\$s/i.test(String(t.moneda ?? t.simbolo ?? "")) ? "USD" : "ARS";
        cauciones.push({ plazo, tna, moneda, neta: Math.max(0, tna - (moneda === "USD" ? 0.4 : 1.8)) });
      }
    } catch (e) {
      console.error("[iol] cauciones:", e);
    }

    const fci: { nombre: string; simbolo: string; tna: number; moneda: "ARS" | "USD"; rescate: string }[] = [];
    try {
      const list = await getJson<Row[]>("/api/v2/Titulos/FCI", access);
      for (const f of list ?? []) {
        const tipo = String(f.tipoFondo ?? f.tipo ?? "");
        if (!/dinero|money|liquidez|plazo_fijo|corto/i.test(tipo)) continue;
        const mensual = num(f.variacionMensual);
        const anual = num(f.variacionAnual);
        const tna = mensual > 0 ? mensual * 12 : anual > 0 ? anual : NaN;
        if (!(tna > 0) || tna > 300) continue;
        fci.push({
          nombre: String(f.descripcion ?? f.simbolo ?? "FCI"), simbolo: String(f.simbolo ?? ""), tna,
          moneda: /dolar|usd/i.test(String(f.moneda ?? "")) ? "USD" : "ARS", rescate: String(f.rescate ?? ""),
        });
      }
      fci.sort((a, b) => b.tna - a.tna);
    } catch (e) {
      console.error("[iol] fci:", e);
    }

    const data = { updatedAt: new Date().toISOString(), cauciones: cauciones.sort((a, b) => a.plazo - b.plazo), fci: fci.slice(0, 8) };
    rateCache.set(key, { at: Date.now(), data });
    res.json(data);
  }),
);

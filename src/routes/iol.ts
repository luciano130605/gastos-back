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
    const link = await IolLink.findOne({ user: req.user!._id });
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

    const [estado, porta] = await Promise.all([
      getJson<{ cuentas: Cuenta[] }>("/api/v2/estadocuenta", t.access_token),
      getJson<{ activos: Activo[] }>("/api/v2/portafolio/argentina", t.access_token).catch(() => ({ activos: [] as Activo[] })),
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

import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { LoginToken, User } from "../models/index.js";
import { clearSession, hashToken, newToken, requireAuth, setSession } from "../lib/auth.js";
import { h } from "../lib/http.js";
import { sendMagicLink } from "../lib/email.js";

export const auth = Router();
const webUrl = () => (process.env.WEB_URL ?? "http://localhost:3000").replace(/\/$/, "");
const safeNext = (n?: string) => (n && n.startsWith("/") && !n.startsWith("//") ? n : "/viajes");

const loginLimit = rateLimit({ windowMs: 15 * 60_000, limit: 8, standardHeaders: true, legacyHeaders: false, message: { error: "Demasiados intentos, esperá unos minutos" } });

auth.post(
  "/login",
  loginLimit,
  h(async (req, res) => {
    const { email, next } = z
      .object({ email: z.email("Revisá el mail").transform((s) => s.trim().toLowerCase()), next: z.string().optional() })
      .parse(req.body);
    const token = newToken();
    await LoginToken.create({ email, tokenHash: hashToken(token), next: safeNext(next), expiresAt: new Date(Date.now() + 24 * 3600_000) });
    await sendMagicLink(email, `${webUrl()}/api/auth/verify?token=${token}`);
    res.json({ ok: true });
  }),
);

auth.get(
  "/verify",
  h(async (req, res) => {
    const token = String(req.query.token ?? "");
    const lt = token ? await LoginToken.findOneAndDelete({ tokenHash: hashToken(token), expiresAt: { $gt: new Date() } }) : null;
    if (!lt) return res.redirect("/login?error=Verification");
    const user = await User.findOneAndUpdate({ email: lt.email }, { $setOnInsert: { email: lt.email } }, { upsert: true, new: true });
    await setSession(res, String(user._id));
    res.redirect(safeNext(lt.next));
  }),
);

auth.post("/logout", (_req, res) => {
  clearSession(res);
  res.json({ ok: true });
});

export const me = Router();
me.use(requireAuth);
me.get("/", (req, res) => {
  const u = req.user!;
  res.json({ id: String(u._id), email: u.email, name: u.name ?? null });
});
me.patch(
  "/",
  h(async (req, res) => {
    const { name } = z.object({ name: z.string().trim().min(1, "Poné tu nombre").max(30) }).parse(req.body);
    await User.updateOne({ _id: req.user!._id }, { name });
    res.json({ ok: true });
  }),
);

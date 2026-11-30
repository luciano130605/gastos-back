import { Router } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { Invite, LoginToken, Trip, User } from "../models/index.js";
import type { Types } from "mongoose";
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
    const { email, next, invite } = z
      .object({ email: z.email("Revisá el mail").transform((s) => s.trim().toLowerCase()), next: z.string().optional(), invite: z.string().max(100).optional() })
      .parse(req.body);
    const token = newToken();
    const inv = invite ? await Invite.findOne({ token: invite }).lean() : null;
    const trip = inv ? await Trip.findById(inv.trip, "name").lean() : null;
    await LoginToken.create({ email, tokenHash: hashToken(token), next: safeNext(next), invite: inv ? invite : undefined, expiresAt: new Date(Date.now() + 24 * 3600_000) });
    await sendMagicLink(email, `${webUrl()}/api/auth/verify?token=${token}`, trip?.name);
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
    if (lt.invite) {
      const inv = await Invite.findOne({ token: lt.invite });
      const tripId = inv ? await joinTrip(inv, user._id) : null;
      if (tripId) return res.redirect(`/viajes/${tripId}`);
    }
    res.redirect(safeNext(lt.next));
  }),
);

/** Suma al usuario al viaje de la invitación. Devuelve el id del viaje, o null si la invitación ya no sirve. */
async function joinTrip(inv: InstanceType<typeof Invite>, userId: Types.ObjectId) {
  if ((!inv.reusable && inv.acceptedAt) || inv.expiresAt < new Date()) return null;
  const trip = await Trip.findById(inv.trip);
  if (!trip) return null;
  if (!trip.members.some((m) => m.user.equals(userId))) {
    if (trip.members.length >= 12) return null;
    trip.members.push({ user: userId, role: "MEMBER" });
    await trip.save();
  }
  if (!inv.reusable) {
    inv.acceptedAt = new Date();
    inv.mailToken = undefined;
    await inv.save();
  }
  return String(trip._id);
}

/**
 * Link del mail de invitación: como el mail llegó a esa casilla, tocarlo alcanza para entrar
 * (se crea la cuenta si no existía) y quedar sumado al viaje. Sirve una sola vez.
 */
auth.get(
  "/invite",
  h(async (req, res) => {
    const t = String(req.query.t ?? "");
    const inv = t ? await Invite.findOne({ mailToken: t }) : null;
    if (!inv?.email) return res.redirect("/login?error=Invite");
    const user = await User.findOneAndUpdate({ email: inv.email }, { $setOnInsert: { email: inv.email } }, { upsert: true, new: true });
    const tripId = await joinTrip(inv, user._id);
    if (!tripId) return res.redirect("/login?error=Invite");
    await setSession(res, String(user._id));
    res.redirect(`/viajes/${tripId}`);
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

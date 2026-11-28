import { randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";
import { Types } from "mongoose";
import { Expense, Invite, Payment, Trip, User } from "../models/index.js";
import { requireAuth } from "../lib/auth.js";
import { bad, forbidden, h, notFound, oid } from "../lib/http.js";
import { CATEGORY_KEYS } from "../lib/categories.js";
import { getRatesCached, isRateType } from "../lib/dolar.js";
import { sendInvite } from "../lib/email.js";
import { ym } from "../lib/money.js";

export const trips = Router();
trips.use(requireAuth);

const webUrl = () => (process.env.WEB_URL ?? "http://localhost:3000").replace(/\/$/, "");
const uid = (req: Request) => req.user!._id;
const inviteUrl = (token: string) => `${webUrl()}/invitacion/${token}`;
const nameOf = (u: { name?: string | null; email: string }) => u.name || u.email.split("@")[0];

/** Busca el viaje y verifica que el usuario sea miembro. */
async function loadTrip(req: Request, id: string | string[]) {
  if (Array.isArray(id)) throw notFound("Ese viaje no existe");
  oid.parse(id);
  const trip = await Trip.findById(id);
  if (!trip) throw notFound("Ese viaje no existe");
  const me = trip.members.find((m) => m.user.equals(uid(req)));
  if (!me) throw forbidden("No sos parte de este viaje");
  return { trip, me };
}

/* ---------- validación ---------- */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Fecha inválida");
const budgets = z
  .record(z.string(), z.number().nonnegative())
  .transform((b) => Object.fromEntries(Object.entries(b).filter(([k, v]) => (CATEGORY_KEYS as string[]).includes(k) && v > 0)));
const tripBody = z.object({
  name: z.string().trim().min(1, "Ponele nombre al viaje").max(40),
  destination: z.string().trim().max(40).nullish(),
  startDate: date.nullish(),
  endDate: date.nullish(),
  currency: z.enum(["ARS", "USD"]),
  budgets,
  rateType: z.string().refine(isRateType, "Tipo de dólar inválido").optional(),
});
const expenseBody = z.object({
  description: z.string().trim().min(1, "Poné una descripción").max(60),
  amount: z.number({ error: "Poné un monto" }).positive("El monto tiene que ser mayor a 0").max(1e11),
  currency: z.enum(["ARS", "USD"]),
  category: z.enum(CATEGORY_KEYS as [string, ...string[]]),
  payerId: oid,
  splitAmong: z.array(oid).min(1, "Elegí entre quiénes se divide"),
  installments: z.number().int().min(1).max(48),
  firstInstallment: z.string().regex(/^\d{4}-\d{2}$/).optional(),
});

/* ---------- viajes ---------- */

trips.get(
  "/",
  h(async (req, res) => {
    const list = await Trip.find({ "members.user": uid(req) })
      .sort({ startDate: 1, createdAt: -1 })
      .populate<{ members: { _id: Types.ObjectId; user: { name?: string; email: string } }[] }>("members.user", "name email")
      .lean();
    const counts = await Expense.aggregate<{ _id: Types.ObjectId; n: number }>([
      { $match: { trip: { $in: list.map((t) => t._id) } } },
      { $group: { _id: "$trip", n: { $sum: 1 } } },
    ]);
    res.json(
      list.map((t) => ({
        id: String(t._id),
        name: t.name,
        destination: t.destination ?? null,
        startDate: t.startDate ?? null,
        endDate: t.endDate ?? null,
        currency: t.currency,
        budgets: t.budgets ?? {},
        expenses: counts.find((c) => c._id.equals(t._id))?.n ?? 0,
        members: t.members.map((m) => ({ id: String(m._id), name: nameOf(m.user) })),
      })),
    );
  }),
);

trips.post(
  "/",
  h(async (req, res) => {
    const d = tripBody.parse(req.body);
    if (d.startDate && d.endDate && d.endDate < d.startDate) throw bad("La vuelta es antes que la ida");
    const trip = await Trip.create({ ...d, destination: d.destination || undefined, startDate: d.startDate || undefined, endDate: d.endDate || undefined, members: [{ user: uid(req), role: "OWNER" }] });
    res.status(201).json({ id: String(trip._id) });
  }),
);

trips.get(
  "/:id",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const [users, expenses, payments, invites] = await Promise.all([
      User.find({ _id: { $in: trip.members.map((m) => m.user) } }).lean(),
      Expense.find({ trip: trip._id }).sort({ createdAt: -1 }).lean(),
      Payment.find({ trip: trip._id }).sort({ createdAt: -1 }).lean(),
      Invite.find({ trip: trip._id, acceptedAt: null, expiresAt: { $gt: new Date() } }).sort({ createdAt: -1 }).lean(),
    ]);
    res.json({
      id: String(trip._id),
      name: trip.name,
      destination: trip.destination ?? null,
      startDate: trip.startDate ?? null,
      endDate: trip.endDate ?? null,
      currency: trip.currency,
      budgets: Object.fromEntries(trip.budgets ?? []),
      rateType: trip.rateType,
      members: trip.members.map((m) => {
        const u = users.find((x) => x._id.equals(m.user))!;
        return { id: String(m._id), userId: String(m.user), role: m.role, name: nameOf(u), email: u.email };
      }),
      expenses: expenses.map((e) => ({
        id: String(e._id), description: e.description, amount: e.amount, currency: e.currency, rate: e.rate,
        category: e.category, payerId: String(e.payer), splitAmong: e.splitAmong.map(String),
        installments: e.installments, firstInstallment: e.firstInstallment, createdAt: e.createdAt.toISOString(),
      })),
      payments: payments.map((p) => ({ id: String(p._id), fromId: String(p.from), toId: String(p.to), amountArs: p.amountArs, createdAt: p.createdAt.toISOString() })),
      invites: invites
        .filter((i) => !i.reusable)
        .map((i) => ({ id: String(i._id), email: i.email ?? "", code: i.code, url: inviteUrl(i.token), createdAt: i.createdAt.toISOString() })),
      shareLink: (() => {
        const s = invites.find((i) => i.reusable);
        return s ? { id: String(s._id), code: s.code, url: inviteUrl(s.token), expiresAt: s.expiresAt.toISOString() } : null;
      })(),
    });
  }),
);

trips.patch(
  "/:id",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const d = tripBody.partial().parse(req.body);
    const start = d.startDate !== undefined ? d.startDate : trip.startDate;
    const end = d.endDate !== undefined ? d.endDate : trip.endDate;
    if (start && end && end < start) throw bad("La vuelta es antes que la ida");
    if (d.name !== undefined) trip.name = d.name;
    if (d.destination !== undefined) trip.destination = d.destination || undefined;
    if (d.startDate !== undefined) trip.startDate = d.startDate || undefined;
    if (d.endDate !== undefined) trip.endDate = d.endDate || undefined;
    if (d.currency !== undefined) trip.currency = d.currency;
    if (d.budgets !== undefined) trip.set("budgets", d.budgets);
    if (d.rateType !== undefined) trip.rateType = d.rateType as typeof trip.rateType;
    await trip.save();
    res.json({ ok: true });
  }),
);

trips.delete(
  "/:id",
  h(async (req, res) => {
    const { trip, me } = await loadTrip(req, req.params.id);
    if (me.role !== "OWNER") throw forbidden("Solo quien creó el viaje puede borrarlo");
    await Promise.all([Expense.deleteMany({ trip: trip._id }), Payment.deleteMany({ trip: trip._id }), Invite.deleteMany({ trip: trip._id })]);
    await trip.deleteOne();
    res.json({ ok: true });
  }),
);

/* ---------- gastos ---------- */

trips.post(
  "/:id/expenses",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const d = expenseBody.parse(req.body);
    const ids = new Set(trip.members.map((m) => String(m._id)));
    if (!ids.has(d.payerId) || d.splitAmong.some((i) => !ids.has(i))) throw bad("Integrante inválido");
    const rate = d.currency === "USD" ? (await getRatesCached()).values[isRateType(trip.rateType) ? trip.rateType : "blue"] : 1;
    const e = await Expense.create({
      trip: trip._id, description: d.description, amount: d.amount, currency: d.currency, rate, category: d.category,
      payer: d.payerId, splitAmong: [...new Set(d.splitAmong)], installments: d.installments,
      firstInstallment: d.firstInstallment ?? ym(), createdBy: uid(req),
    });
    res.status(201).json({ id: String(e._id) });
  }),
);

trips.delete(
  "/:id/expenses/:expenseId",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const r = await Expense.deleteOne({ _id: oid.parse(req.params.expenseId), trip: trip._id });
    if (!r.deletedCount) throw notFound("Ese gasto no existe");
    res.json({ ok: true });
  }),
);

/* ---------- pagos ---------- */

trips.post(
  "/:id/payments",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const d = z.object({ fromId: oid, toId: oid, amountArs: z.number().positive() }).parse(req.body);
    const ids = new Set(trip.members.map((m) => String(m._id)));
    if (d.fromId === d.toId || !ids.has(d.fromId) || !ids.has(d.toId)) throw bad("Pago inválido");
    const p = await Payment.create({ trip: trip._id, from: d.fromId, to: d.toId, amountArs: d.amountArs });
    res.status(201).json({ id: String(p._id) });
  }),
);

trips.delete(
  "/:id/payments/:paymentId",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const r = await Payment.deleteOne({ _id: oid.parse(req.params.paymentId), trip: trip._id });
    if (!r.deletedCount) throw notFound("Ese pago no existe");
    res.json({ ok: true });
  }),
);

/* ---------- miembros e invitaciones ---------- */

trips.delete(
  "/:id/members/:memberId",
  h(async (req, res) => {
    const { trip, me } = await loadTrip(req, req.params.id);
    const target = trip.members.id(oid.parse(req.params.memberId));
    if (!target) throw notFound("Esa persona no está en el viaje");
    if (me.role !== "OWNER" && !target._id.equals(me._id)) throw forbidden("Solo quien creó el viaje puede quitar gente");
    if (target.role === "OWNER") throw bad("No se puede quitar a quien creó el viaje");
    const used = await Expense.exists({ trip: trip._id, $or: [{ payer: target._id }, { splitAmong: target._id }] });
    const paid = await Payment.exists({ trip: trip._id, $or: [{ from: target._id }, { to: target._id }] });
    if (used || paid) throw bad("Tiene gastos o pagos cargados: borralos primero");
    target.deleteOne();
    await trip.save();
    res.json({ ok: true });
  }),
);

const CODE_ABC = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(randomBytes(6), (b) => CODE_ABC[b % CODE_ABC.length]).join("");
async function uniqueCode() {
  let code = newCode();
  while (await Invite.exists({ code })) code = newCode();
  return code;
}

/** Link y código para compartir (sin mail). Lo usan varias personas. Con { reset: true } se genera uno nuevo. */
trips.post(
  "/:id/share-link",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const { reset } = z.object({ reset: z.boolean().optional() }).parse(req.body ?? {});
    let inv = await Invite.findOne({ trip: trip._id, reusable: true, expiresAt: { $gt: new Date() } });
    if (inv && reset) {
      await inv.deleteOne();
      inv = null;
    }
    if (!inv) {
      await Invite.deleteMany({ trip: trip._id, reusable: true });
      inv = await Invite.create({
        trip: trip._id, reusable: true, token: randomBytes(24).toString("base64url"), code: await uniqueCode(),
        invitedBy: uid(req), expiresAt: new Date(Date.now() + 30 * 864e5),
      });
    }
    res.json({ id: String(inv._id), code: inv.code, url: inviteUrl(inv.token), expiresAt: inv.expiresAt.toISOString() });
  }),
);

trips.post(
  "/:id/invites",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    const { email } = z.object({ email: z.email("Revisá el mail").transform((s) => s.trim().toLowerCase()) }).parse(req.body);
    const users = await User.find({ _id: { $in: trip.members.map((m) => m.user) } }, "email").lean();
    if (users.some((u) => u.email === email)) throw bad("Esa persona ya está en el viaje");
    if (trip.members.length >= 12) throw bad("Máximo 12 viajeros");

    let inv = await Invite.findOne({ trip: trip._id, email, acceptedAt: null });
    const expiresAt = new Date(Date.now() + 14 * 864e5);
    if (inv) {
      inv.expiresAt = expiresAt;
      await inv.save();
    } else {
      inv = await Invite.create({ trip: trip._id, email, token: randomBytes(24).toString("base64url"), code: await uniqueCode(), invitedBy: uid(req), expiresAt });
    }
    let emailSent = true;
    let emailError: string | undefined;
    try {
      await sendInvite({
      to: email,
      inviter: nameOf(req.user!),
      trip: trip.name,
      destination: trip.destination,
      startDate: trip.startDate ? new Date(`${trip.startDate}T00:00:00Z`) : null,
      endDate: trip.endDate ? new Date(`${trip.endDate}T00:00:00Z`) : null,
      url: `${webUrl()}/invitacion/${inv.token}`,
      code: inv.code,
      joinUrl: `${webUrl()}/viajes`,
      });
    } catch (e) {
      emailSent = false;
      emailError = e instanceof Error ? e.message : "No se pudo mandar el mail";
      console.error("[invite] mail fallido:", emailError);
    }
    res.status(201).json({ ok: true, emailSent, emailError, code: inv.code, url: inviteUrl(inv.token) });
  }),
);

trips.delete(
  "/:id/invites/:inviteId",
  h(async (req, res) => {
    const { trip } = await loadTrip(req, req.params.id);
    await Invite.deleteOne({ _id: oid.parse(req.params.inviteId), trip: trip._id });
    res.json({ ok: true });
  }),
);

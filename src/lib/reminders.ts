import { Contribution, Placement, Trip, User } from "../models/index.js";
import { getRatesCached, isRateType } from "./dolar.js";
import { sendReminder } from "./email.js";

const webUrl = () => (process.env.WEB_URL ?? "http://localhost:3000").replace(/\/$/, "");
const BA = "America/Argentina/Buenos_Aires";
const todayBA = () => new Date().toLocaleDateString("en-CA", { timeZone: BA });
const addDays = (s: string, n: number) => {
  const d = new Date(`${s}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const money = (n: number, cur: "ARS" | "USD" = "ARS") => `${cur === "USD" ? "US$ " : "$ "}${Math.round(n).toLocaleString("es-AR")}`;
const KIND: Record<string, string> = { caucion: "caución", fci: "FCI", plazo_fijo: "plazo fijo", cuenta: "cuenta remunerada", acciones: "inversión en acciones", cripto: "inversión cripto", efectivo: "reserva" };

let running = false;

/**
 * Manda los recordatorios pendientes. Es idempotente: se puede llamar cada hora.
 * - Aporte mensual: a cada viajero con `reminderDay`, una vez por mes, mientras el viaje no salió.
 * - Vencimientos: el día anterior y el mismo día en que vence una caución o un plazo fijo.
 */
export async function runReminders() {
  if (running) return { skipped: true };
  running = true;
  const sent = { contributions: 0, placements: 0, errors: 0 };
  try {
    const today = todayBA();
    const day = Number(today.slice(8));
    const month = today.slice(0, 7);
    const rates = await getRatesCached();

    // ---- aportes ----
    const trips = await Trip.find({ "members.reminderDay": { $lte: day }, $or: [{ startDate: { $gt: today } }, { startDate: null }] });
    for (const trip of trips) {
      const due = trip.members.filter((m) => m.reminderDay && m.reminderDay <= day && m.lastReminder !== month);
      if (!due.length) continue;
      const rate = rates.values[isRateType(trip.rateType) ? trip.rateType : "blue"];
      const toArs = (v: number) => v * (trip.currency === "USD" ? rate : 1);
      const goal = [...(trip.budgets?.values() ?? [])].reduce((a, v) => a + toArs(v), 0);
      const contribs = await Contribution.find({ trip: trip._id }).lean();
      const aportado = contribs.reduce((a, c) => a + c.amount * (c.currency === "USD" ? rate : 1), 0);
      const falta = Math.max(0, goal - aportado);
      const daysLeft = trip.startDate ? Math.max(1, Math.round((new Date(`${trip.startDate}T12:00:00Z`).getTime() - new Date(`${today}T12:00:00Z`).getTime()) / 864e5)) : 30;
      const months = Math.max(1, Math.ceil(daysLeft / 30));
      const each = falta / trip.members.length / months;
      for (const m of due) {
        const u = await User.findById(m.user, "email name").lean();
        if (!u) continue;
        try {
          if (falta > 0) {
            await sendReminder({
              to: u.email,
              subject: `Te toca poner ${money(each)} para "${trip.name}"`,
              label: "Recordatorio de aporte",
              title: `Te toca poner ${money(each)}`,
              body: `Para llegar a la meta de <b>${trip.name}</b> faltan ${money(falta)}. Dividido entre ${trip.members.length} y ${months} mes${months === 1 ? "" : "es"}, a cada uno le toca ${money(each)} este mes.`,
              cta: { href: `${webUrl()}/viajes/${trip._id}`, label: "Cargar mi aporte" },
            });
            sent.contributions++;
          }
          m.lastReminder = month;
        } catch (e) {
          sent.errors++;
          console.error("[reminders] aporte:", e);
        }
      }
      await trip.save();
    }

    // ---- vencimientos ----
    const tomorrow = addDays(today, 1);
    const placements = await Placement.find({ closedAt: null, endDate: { $lte: tomorrow, $exists: true } });
    for (const p of placements) {
      const tag = p.endDate === tomorrow ? "pre" : "due";
      if (p.notified.includes(tag)) continue;
      const trip = await Trip.findById(p.trip);
      if (!trip) continue;
      const users = await User.find({ _id: { $in: trip.members.map((m) => m.user) } }, "email").lean();
      const what = `${KIND[p.kind] ?? "inversión"}${p.where ? ` en ${p.where}` : ""}`;
      const title = tag === "pre" ? `Mañana vence tu ${what}` : `Hoy vence tu ${what}`;
      try {
        for (const u of users) {
          await sendReminder({
            to: u.email,
            subject: `${title} (${trip.name})`,
            label: "Vencimiento",
            title,
            body: `Son ${money(p.amount, p.currency === "USD" ? "USD" : "ARS")}${p.tna ? ` al ${p.tna}% TNA` : ""} del pozo de <b>${trip.name}</b>. Decidí si la renovás o la sacás, y después cargá cuánto volvió en la app.`,
            cta: { href: `${webUrl()}/viajes/${trip._id}`, label: "Ver el pozo" },
          });
        }
        p.notified.push(tag);
        await p.save();
        sent.placements++;
      } catch (e) {
        sent.errors++;
        console.error("[reminders] vencimiento:", e);
      }
    }
    return sent;
  } finally {
    running = false;
  }
}

import { Router } from "express";
import { z } from "zod";
import { Invite, Trip, User } from "../models/index.js";
import { requireAuth } from "../lib/auth.js";
import { bad, h, notFound } from "../lib/http.js";

export const invites = Router();
const valid = { acceptedAt: null, expiresAt: { $gt: new Date(0) } };

/** Vista previa pública de una invitación (para la página /invitacion/:token). */
invites.get(
  "/:token",
  h(async (req, res) => {
    const inv = await Invite.findOne({ token: req.params.token }).lean();
    if (!inv) throw notFound("Esta invitación no existe");
    const [trip, by] = await Promise.all([Trip.findById(inv.trip).lean(), User.findById(inv.invitedBy, "name email").lean()]);
    if (!trip) throw notFound("El viaje ya no existe");
    const alreadyMember = !!req.user && trip.members.some((m) => m.user.equals(req.user!._id));
    res.json({
      valid: (inv.reusable || !inv.acceptedAt) && inv.expiresAt > new Date(),
      email: inv.email ?? null,
      invitedBy: by?.name || by?.email || "Alguien",
      tripId: alreadyMember ? String(trip._id) : null,
      trip: { name: trip.name, destination: trip.destination ?? null, startDate: trip.startDate ?? null, endDate: trip.endDate ?? null },
    });
  }),
);

/** Acepta con el token del link o con el código de 6 caracteres. */
invites.post(
  "/accept",
  requireAuth,
  h(async (req, res) => {
    const body = z.union([z.object({ token: z.string().min(10) }), z.object({ code: z.string() })]).parse(req.body);
    const filter = "token" in body ? { token: body.token } : { code: body.code.toUpperCase().replace(/[^A-Z0-9]/g, "") };
    if ("code" in filter && filter.code?.length !== 6) throw bad("El código tiene 6 caracteres");
    const inv = await Invite.findOne({ ...filter, ...valid });
    if (!inv || inv.expiresAt < new Date()) throw bad("Ese código o link no es válido o ya se usó");
    const trip = await Trip.findById(inv.trip);
    if (!trip) throw notFound("El viaje ya no existe");
    if (!trip.members.some((m) => m.user.equals(req.user!._id))) {
      if (trip.members.length >= 12) throw bad("El viaje ya tiene 12 viajeros");
      trip.members.push({ user: req.user!._id, role: "MEMBER" });
      await trip.save();
    }
    if (!inv.reusable) {
      inv.acceptedAt = new Date();
      await inv.save();
    }
    res.json({ tripId: String(trip._id) });
  }),
);

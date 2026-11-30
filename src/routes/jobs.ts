import { Router } from "express";
import { h, HttpError } from "../lib/http.js";
import { runReminders } from "../lib/reminders.js";

/** Para un cron externo (cron-job.org, GitHub Actions): POST /jobs/reminders con el header x-job-secret. */
export const jobs = Router();
jobs.post(
  "/reminders",
  h(async (req, res) => {
    const secret = process.env.JOB_SECRET;
    if (!secret || req.get("x-job-secret") !== secret) throw new HttpError(401, "No autorizado");
    res.json(await runReminders());
  }),
);

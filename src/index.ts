import express from "express";
import mongoose from "mongoose";
import helmet from "helmet";
import cors from "cors";
import cookieParser from "cookie-parser";
import { auth, me } from "./routes/auth.js";
import { trips } from "./routes/trips.js";
import { invites } from "./routes/invites.js";
import { iol } from "./routes/iol.js";
import { jobs } from "./routes/jobs.js";
import { runReminders } from "./lib/reminders.js";
import { loadUser } from "./lib/auth.js";
import { errorHandler } from "./lib/http.js";
import { getRatesCached } from "./lib/dolar.js";
import { getYields } from "./lib/yields.js";

const app = express();
app.set("trust proxy", 1); // Render pone un proxy adelante
app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: process.env.WEB_URL ?? "http://localhost:3000", credentials: true }));
app.use(express.json({ limit: "100kb" }));
app.use(cookieParser());
app.use(loadUser);

app.get("/health", (_req, res) => res.json({ ok: true, db: mongoose.connection.readyState === 1 }));
app.get("/rates", async (_req, res, next) => {
  try {
    res.set("Cache-Control", "public, max-age=300").json(await getRatesCached());
  } catch (e) {
    next(e);
  }
});
app.get("/yields", async (_req, res, next) => {
  try {
    res.set("Cache-Control", "public, max-age=900").json(await getYields());
  } catch (e) {
    next(e);
  }
});
app.use("/auth", auth);
app.use("/me", me);
app.use("/trips", trips);
app.use("/invites", invites);
app.use("/iol", iol);
app.use("/jobs", jobs);
app.use((_req, res) => res.status(404).json({ error: "Ruta inexistente" }));
app.use(errorHandler);

const port = Number(process.env.PORT ?? 4000);
const uri = process.env.MONGODB_URI;
if (!uri) {
  console.error("Falta MONGODB_URI");
  process.exit(1);
}
if (process.env.NODE_ENV === "production" && !process.env.JWT_SECRET) {
  console.error("Falta JWT_SECRET");
  process.exit(1);
}

await mongoose.connect(uri);
await Promise.all(mongoose.modelNames().map((n) => mongoose.model(n).syncIndexes()));
app.listen(port, () => console.log(`API lista en :${port}`));

// Recordatorios: además del cron externo, mientras el servidor está despierto revisa cada 30 min.
const tick = () => runReminders().then((r) => r && "contributions" in r && (r.contributions || r.placements) && console.log("[reminders]", r)).catch((e) => console.error("[reminders]", e));
setTimeout(tick, 60_000);
setInterval(tick, 30 * 60_000);

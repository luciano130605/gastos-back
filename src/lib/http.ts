import type { NextFunction, Request, Response, RequestHandler } from "express";
import { z } from "zod";
import mongoose from "mongoose";

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const bad = (msg: string) => new HttpError(400, msg);
export const notFound = (msg = "No encontrado") => new HttpError(404, msg);
export const forbidden = (msg = "No tenés acceso") => new HttpError(403, msg);

/** Envuelve handlers async para que los errores lleguen al middleware de errores. */
export const h =
  (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler =>
  (req, res, next) => {
    fn(req, res).catch(next);
  };

export const oid = z.string().refine((s) => mongoose.isValidObjectId(s), "Id inválido");

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof z.ZodError) return res.status(400).json({ error: err.issues[0]?.message ?? "Datos inválidos" });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
  console.error(err);
  res.status(500).json({ error: "Algo salió mal, probá de nuevo" });
}

import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { SignJWT, jwtVerify } from "jose";
import { User, type UserDoc } from "../models/index.js";
import { HttpError } from "./http.js";

const COOKIE = "vec_session";
const MAX_AGE = 30 * 24 * 3600 * 1000;
const secret = () => new TextEncoder().encode(process.env.JWT_SECRET ?? "dev-secret-cambialo");

export const newToken = () => randomBytes(32).toString("base64url");
export const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export async function setSession(res: Response, userId: string) {
  const jwt = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(userId).setIssuedAt().setExpirationTime("30d").sign(secret());
  res.cookie(COOKIE, jwt, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: MAX_AGE,
    path: "/",
  });
}

export const clearSession = (res: Response) => res.clearCookie(COOKIE, { path: "/" });

declare module "express-serve-static-core" {
  interface Request {
    user?: UserDoc;
  }
}

/** Carga req.user si hay sesión válida. */
export async function loadUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    try {
      const { payload } = await jwtVerify(token, secret());
      const u = await User.findById(payload.sub).lean<UserDoc>();
      if (u) req.user = u;
    } catch {
      /* sesión inválida o vencida */
    }
  }
  next();
}

export function requireAuth(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, "Tenés que entrar primero"));
  next();
}

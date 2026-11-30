import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/** Clave AES-256 desde IOL_ENC_KEY (o, si falta, derivada de JWT_SECRET). */
function key() {
  const raw = process.env.IOL_ENC_KEY ?? process.env.JWT_SECRET ?? "dev-secret-cambialo";
  return createHash("sha256").update(raw).digest();
}

export function encrypt(text: string) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([c.update(text, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString("base64url")).join(".");
}

export function decrypt(payload: string) {
  const [iv, tag, enc] = payload.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = createDecipheriv("aes-256-gcm", key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString("utf8");
}

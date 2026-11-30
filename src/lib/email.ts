import { Resend } from "resend";

const FROM = process.env.EMAIL_FROM ?? "Viaje en cuentas <onboarding@resend.dev>";
let client: Resend | null = null;

type Mail = { from: string; to: string; subject: string; html: string; text: string };

/** Manda con Resend. Sin RESEND_API_KEY (desarrollo) imprime el mail en la consola. */
async function deliver(m: Mail): Promise<{ error: { message: string } | null }> {
  const key = process.env.RESEND_API_KEY;
  if (!key) {
    if (process.env.MAIL_PREVIEW_DIR) {
      const { writeFileSync } = await import("node:fs");
      writeFileSync(`${process.env.MAIL_PREVIEW_DIR}/${Date.now()}.html`, m.html);
    }
    console.log(`\n[mail] Para: ${m.to}\n[mail] Asunto: ${m.subject}\n[mail] ${m.text}\n`);
    return { error: null };
  }
  client ??= new Resend(key);
  const { error } = await client.emails.send(m);
  return { error: error ? { message: error.message } : null };
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

const INK = "#14160f";
const LIME = "#c9b8ff";
const SOFT = "#f4f6ee";
const MUTE = "#62665a";
const FONT = "'Unbounded','Helvetica Neue',Helvetica,Arial,sans-serif";
const BODY = "'DM Sans','Helvetica Neue',Helvetica,Arial,sans-serif";

const fmtDate = (d?: Date | null) =>
  d ? d.toLocaleDateString("es-AR", { day: "numeric", month: "short", timeZone: "UTC" }) : "—";

/** Avión en SVG no se ve en Gmail: usamos un carácter tipográfico. */
const PLANE = "&#9992;";

function shell(preheader: string, inner: string) {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@700;800&family=DM+Sans:wght@400;600&display=swap" rel="stylesheet">
<title>Viaje en cuentas</title></head>
<body style="margin:0;padding:0;background:${SOFT};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${SOFT};padding:28px 12px">
<tr><td align="center">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
    <tr><td style="padding:0 4px 16px;font:700 15px ${FONT};color:${INK}">
      <span style="display:inline-block;background:${LIME};border-radius:8px;width:28px;height:28px;line-height:28px;text-align:center;font-size:15px;margin-right:8px">${PLANE}</span>Viaje en cuentas
    </td></tr>
    ${inner}
    <tr><td style="padding:20px 6px 0;font:400 12px/1.5 ${BODY};color:${MUTE}">
      Recibiste este mail porque alguien usó tu dirección en Viaje en cuentas. Si no esperabas nada, podés ignorarlo.
    </td></tr>
  </table>
</td></tr></table></body></html>`;
}

function button(href: string, label: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="background:${INK};border-radius:999px">
    <a href="${href}" style="display:inline-block;padding:15px 26px;font:700 15px ${BODY};color:#ffffff;text-decoration:none">${label}</a>
  </td></tr></table>`;
}

export async function sendMagicLink(to: string, url: string, tripName?: string) {
  const inner = `
  <tr><td style="background:${LIME};border-radius:28px;padding:34px 30px">
    <div style="font:600 12px ${BODY};color:${INK};opacity:.65">Acceso</div>
    <div style="font:800 30px/1.1 ${FONT};color:${INK};margin:8px 0 12px">${tripName ? `Sumate a ${esc(tripName)}` : "Entrá con un toque"}</div>
    <div style="font:400 16px/1.55 ${BODY};color:${INK};margin-bottom:24px">Tocá el botón y listo, sin contraseñas${tripName ? ": entrás y quedás sumado al viaje" : ""}. El link vence en 24 horas y sirve una sola vez.</div>
    ${button(url, tripName ? "Entrar y sumarme" : "Entrar a mis viajes")}
  </td></tr>
  <tr><td style="padding:14px 6px 0;font:400 12px/1.5 ${BODY};color:${MUTE};word-break:break-all">
    ¿El botón no anda? Copiá este link: <a href="${url}" style="color:${INK}">${esc(url)}</a>
  </td></tr>`;
  const { error } = await deliver({
    from: FROM,
    to,
    subject: tripName ? `Tu link para sumarte a "${tripName}"` : "Tu link para entrar a Viaje en cuentas",
    html: shell("Tu link para entrar, sin contraseña.", inner),
    text: `Entrá a Viaje en cuentas con este link (vence en 24 h): ${url}`,
  });
  if (error) throw new Error(`No se pudo mandar el mail: ${error.message}`);
}

export async function sendInvite(o: {
  to: string;
  inviter: string;
  trip: string;
  destination?: string | null;
  startDate?: Date | null;
  endDate?: Date | null;
  url: string;
  code: string;
  joinUrl: string;
}) {
  const codeSpaced = `${o.code.slice(0, 3)}&nbsp;${o.code.slice(3)}`;
  const inner = `
  <tr><td style="font:400 16px/1.55 ${BODY};color:${INK};padding:0 6px 16px">
    <b>${esc(o.inviter)}</b> te sumó a un viaje. Van a llevar juntos el presupuesto y los gastos, y la app calcula quién le debe a quién.
  </td></tr>
  <!-- pasaje -->
  <tr><td style="background:${LIME};border-radius:28px 28px 0 0;padding:30px 30px 22px">
    <div style="font:600 12px ${BODY};color:${INK};opacity:.65">Viaje</div>
    <div style="font:800 30px/1.08 ${FONT};color:${INK};margin:6px 0 4px">${esc(o.trip)}</div>
    ${o.destination ? `<div style="font:600 16px ${BODY};color:${INK}">&#9679;&nbsp; ${esc(o.destination)}</div>` : ""}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px"><tr>
      <td style="font:600 12px ${BODY};color:${INK}"><span style="opacity:.65">Ida</span><br><span style="font:700 20px ${FONT}">${fmtDate(o.startDate)}</span></td>
      <td align="center" style="font:400 18px ${BODY};color:${INK};opacity:.7">- - - ${PLANE} - - -</td>
      <td align="right" style="font:600 12px ${BODY};color:${INK}"><span style="opacity:.65">Vuelta</span><br><span style="font:700 20px ${FONT}">${fmtDate(o.endDate)}</span></td>
    </tr></table>
  </td></tr>
  <tr><td style="background:${LIME};padding:0 18px"><div style="border-top:3px dashed rgba(20,22,15,.35);height:0;line-height:0">&nbsp;</div></td></tr>
  <!-- talón -->
  <tr><td style="background:${LIME};border-radius:0 0 28px 28px;padding:22px 30px 30px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
      <td valign="top" style="padding-right:12px">
        <div style="font:600 12px ${BODY};color:${INK};opacity:.65;margin-bottom:10px">Opción 1 · con el link</div>
        ${button(o.url, "Sumarme al viaje")}
      </td>
      <td valign="top" align="right">
        <div style="font:600 12px ${BODY};color:${INK};opacity:.65;margin-bottom:8px">Opción 2 · con el código</div>
        <div style="display:inline-block;background:${INK};color:${LIME};border-radius:14px;padding:10px 16px;font:800 24px ${FONT};letter-spacing:.08em">${codeSpaced}</div>
      </td>
    </tr></table>
  </td></tr>
  <tr><td style="padding:16px 6px 0;font:400 14px/1.55 ${BODY};color:${INK}">
    Para usar el código, entrá a <a href="${o.joinUrl}" style="color:${INK};font-weight:600">${esc(o.joinUrl.replace(/^https?:\/\//, ""))}</a> y tocá <b>"Unirme con código"</b>. La invitación vence en 14 días.
  </td></tr>`;
  const { error } = await deliver({
    from: FROM,
    to: o.to,
    subject: `${o.inviter} te invitó a "${o.trip}"`,
    html: shell(`Sumate con el link o con el código ${o.code}.`, inner),
    text: `${o.inviter} te invitó al viaje "${o.trip}".\n\nOpción 1, con el link: ${o.url}\nOpción 2, con el código ${o.code} en ${o.joinUrl}\n\nLa invitación vence en 14 días.`,
  });
  if (error) throw new Error(`No se pudo mandar el mail: ${error.message}`);
}

/** Recordatorio genérico con el estilo de la app. */
export async function sendReminder(o: { to: string; subject: string; label: string; title: string; body: string; cta: { href: string; label: string } }) {
  const inner = `
  <tr><td style="background:${LIME};border-radius:28px;padding:34px 30px">
    <div style="font:600 12px ${BODY};color:${INK};opacity:.65">${esc(o.label)}</div>
    <div style="font:800 28px/1.12 ${FONT};color:${INK};margin:8px 0 12px">${esc(o.title)}</div>
    <div style="font:400 16px/1.55 ${BODY};color:${INK};margin-bottom:24px">${o.body}</div>
    ${button(o.cta.href, o.cta.label)}
  </td></tr>`;
  const { error } = await deliver({ from: FROM, to: o.to, subject: o.subject, html: shell(o.title, inner), text: `${o.title}\n\n${o.body.replace(/<[^>]+>/g, "")}\n\n${o.cta.href}` });
  if (error) throw new Error(`No se pudo mandar el mail: ${error.message}`);
}

# Viaje en cuentas · API

Backend de [Viaje en cuentas](https://github.com/luciano130605/gastos-front): Express 5 + TypeScript + MongoDB (Mongoose). Se despliega en **Render**.

- **Login sin contraseña** con link mágico por mail (Resend). Sesión en cookie `httpOnly` firmada (JWT, 30 días).
- **Invitaciones** por mail con link `/invitacion/:token` y código de 6 caracteres. Vencen a los 14 días.
- **Dólar** de [dolarapi.com](https://dolarapi.com) con caché de 10 minutos. Cada gasto en USD guarda la cotización del momento.
- El frontend llama a esta API a través de `/api/*` en su propio dominio (rewrite de Next), así la cookie es del mismo sitio.

## API

| Método | Ruta | Qué hace |
|---|---|---|
| POST | `/auth/login` | Manda el link mágico (`{ email, next }`) |
| GET | `/auth/verify?token=` | Valida el link, crea la sesión y redirige |
| POST | `/auth/logout` | Cierra sesión |
| GET / PATCH | `/me` | Usuario actual / cambiar nombre |
| GET | `/rates` | Cotizaciones del dólar |
| GET / POST | `/trips` | Mis viajes / crear viaje |
| GET / PATCH / DELETE | `/trips/:id` | Detalle, editar, borrar (solo quien lo creó) |
| POST / DELETE | `/trips/:id/expenses[/:expenseId]` | Gastos |
| POST / DELETE | `/trips/:id/payments[/:paymentId]` | Pagos entre viajeros |
| POST / DELETE | `/trips/:id/invites[/:inviteId]` | Invitar (o reenviar) / cancelar |
| DELETE | `/trips/:id/members/:memberId` | Quitar viajero |
| GET | `/invites/:token` | Vista previa pública de una invitación |
| POST | `/invites/accept` | Unirse con `{ token }` o `{ code }` |

## Correrlo en tu compu

Necesitás Node 20+ y MongoDB (Atlas gratis o local).

```bash
cp .env.example .env   # completá MONGODB_URI
npm install
npm run dev            # http://localhost:4000
```

Sin `RESEND_API_KEY`, los mails (con el link para entrar) se imprimen en la consola.

## Variables de entorno

| Variable | Qué poner |
|---|---|
| `MONGODB_URI` | Conexión de Atlas con el nombre de la base: `mongodb+srv://usuario:pass@cluster0.xxxxx.mongodb.net/viaje-en-cuentas?retryWrites=true&w=majority` |
| `JWT_SECRET` | Texto largo y aleatorio (`openssl rand -base64 32`). Con el Blueprint se genera solo |
| `RESEND_API_KEY` | Clave de Resend (`re_...`) |
| `EMAIL_FROM` | Remitente de un dominio verificado en Resend: `Viaje en cuentas <viajes@lucianodelapena.com>` |
| `WEB_URL` | URL del frontend en Vercel, sin barra final |
| `NODE_ENV` | `production` |

## Deploy en Render

1. **MongoDB Atlas:** cluster gratis (M0), un usuario en *Database Access* y `0.0.0.0/0` en *Network Access*.
2. **Resend:** verificá tu dominio y creá una API key. Hasta verificarlo, solo manda mails a tu propia dirección.
3. **Render:** *New → Blueprint* con este repo (usa `render.yaml`) y completá las variables.
4. Probá `https://TU-API.onrender.com/health` → `{"ok":true,"db":true}`.

> En el plan gratis, Render apaga el servicio tras 15 minutos sin uso y el primer pedido tarda unos 50 segundos.

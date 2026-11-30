import mongoose, { Schema, type InferSchemaType, type Types } from "mongoose";

/* ---------- usuarios y acceso ---------- */

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, trim: true, maxlength: 30 },
  },
  { timestamps: true },
);

/** Link mágico: guardamos solo el hash del token. Mongo lo borra solo al vencer. */
const loginTokenSchema = new Schema({
  email: { type: String, required: true, lowercase: true },
  tokenHash: { type: String, required: true, unique: true },
  next: { type: String, default: "/viajes" },
  /** Si entró desde una invitación, al validar el link se suma al viaje solo */
  invite: String,
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

/* ---------- viajes ---------- */

const memberSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  role: { type: String, enum: ["OWNER", "MEMBER"], default: "MEMBER" },
  joinedAt: { type: Date, default: Date.now },
  /** Día del mes (1-28) en que quiere el recordatorio de aporte; vacío = sin recordatorio */
  reminderDay: { type: Number, min: 1, max: 28 },
  /** Último mes (YYYY-MM) en que se mandó el recordatorio */
  lastReminder: String,
});

const tripSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 40 },
    destination: { type: String, trim: true, maxlength: 40 },
    startDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    currency: { type: String, enum: ["ARS", "USD"], default: "USD" },
    /** Presupuesto por categoría en `currency`: { comida: 300, alojamiento: 700 } */
    budgets: { type: Map, of: Number, default: {} },
    rateType: { type: String, enum: ["blue", "bolsa", "oficial", "tarjeta"], default: "blue" },
    members: { type: [memberSchema], default: [] },
  },
  { timestamps: true },
);
tripSchema.index({ "members.user": 1 });

const expenseSchema = new Schema(
  {
    trip: { type: Schema.Types.ObjectId, ref: "Trip", required: true, index: true },
    description: { type: String, required: true, trim: true, maxlength: 60 },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ["ARS", "USD"], default: "ARS" },
    /** Pesos por dólar al cargarlo (1 si es en pesos) */
    rate: { type: Number, required: true },
    category: { type: String, required: true },
    /** _id del miembro dentro del viaje */
    payer: { type: Schema.Types.ObjectId, required: true },
    splitAmong: { type: [Schema.Types.ObjectId], required: true },
    installments: { type: Number, default: 1, min: 1, max: 48 },
    /** Mes de la primera cuota, YYYY-MM */
    firstInstallment: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

const paymentSchema = new Schema(
  {
    trip: { type: Schema.Types.ObjectId, ref: "Trip", required: true, index: true },
    from: { type: Schema.Types.ObjectId, required: true },
    to: { type: Schema.Types.ObjectId, required: true },
    amountArs: { type: Number, required: true, min: 0 },
  },
  { timestamps: true },
);

const inviteSchema = new Schema(
  {
    trip: { type: Schema.Types.ObjectId, ref: "Trip", required: true, index: true },
    /** Vacío en el link para compartir del viaje */
    email: { type: String, lowercase: true },
    /** true = link/código para compartir: lo usan varias personas hasta que vence o se regenera */
    reusable: { type: Boolean, default: false },
    token: { type: String, required: true, unique: true },
    /** Token secreto que solo va en el mail: tocar ese link entra y suma al viaje sin pedir otro mail */
    mailToken: { type: String, unique: true, sparse: true },
    code: { type: String, required: true, unique: true },
    invitedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
    expiresAt: { type: Date, required: true },
    acceptedAt: Date,
  },
  { timestamps: true },
);

export const User = mongoose.model("User", userSchema);
export const LoginToken = mongoose.model("LoginToken", loginTokenSchema);
export const Trip = mongoose.model("Trip", tripSchema);
export const Expense = mongoose.model("Expense", expenseSchema);
export const Payment = mongoose.model("Payment", paymentSchema);
export const Invite = mongoose.model("Invite", inviteSchema);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: Types.ObjectId };
export type TripDoc = InferSchemaType<typeof tripSchema> & { _id: Types.ObjectId };

/* ---------- pozo: aportes e inversiones ---------- */

const contributionSchema = new Schema(
  {
    trip: { type: Schema.Types.ObjectId, ref: "Trip", required: true, index: true },
    /** _id del miembro que aportó */
    member: { type: Schema.Types.ObjectId, required: true },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ["ARS", "USD"], default: "ARS" },
    /** Pesos por dólar al cargarlo (1 si es en pesos) */
    rate: { type: Number, required: true },
    note: { type: String, trim: true, maxlength: 60 },
    /** Fecha del aporte, YYYY-MM-DD */
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

/** Dónde está la plata del pozo: una caución, un FCI, un plazo fijo, una cuenta. */
const placementSchema = new Schema(
  {
    trip: { type: Schema.Types.ObjectId, ref: "Trip", required: true, index: true },
    kind: { type: String, enum: ["caucion", "fci", "plazo_fijo", "cuenta", "acciones", "cripto", "efectivo"], required: true },
    /** Moneda de la inversión: el monto y lo que vuelve están en esta moneda */
    currency: { type: String, enum: ["ARS", "USD"], default: "ARS" },
    /** Dónde: IOL, Banco Nación, Mercado Pago… */
    where: { type: String, trim: true, maxlength: 40 },
    /** Monto colocado, en `currency` */
    amount: { type: Number, required: true, min: 0 },
    /** TNA en % (ej. 32.5). Para FCI es estimada. */
    tna: { type: Number, min: 0, max: 1000 },
    startDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    /** Vencimiento (caución, plazo fijo) */
    endDate: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    /** Al cerrarla: cuánto volvió en total */
    finalAmount: { type: Number, min: 0 },
    closedAt: Date,
    /** Avisos de vencimiento ya mandados: "pre" (día antes) y "due" (el día) */
    notified: { type: [String], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  },
  { timestamps: true },
);

/** Conexión de solo lectura con IOL: guardamos el refresh token cifrado, nunca la contraseña. */
const iolLinkSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    username: { type: String, required: true },
    refreshEnc: { type: String, required: true },
    refreshExpires: Date,
  },
  { timestamps: true },
);

export const IolLink = mongoose.model("IolLink", iolLinkSchema);
export const Contribution = mongoose.model("Contribution", contributionSchema);
export const Placement = mongoose.model("Placement", placementSchema);

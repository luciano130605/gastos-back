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
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

/* ---------- viajes ---------- */

const memberSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: "User", required: true },
  role: { type: String, enum: ["OWNER", "MEMBER"], default: "MEMBER" },
  joinedAt: { type: Date, default: Date.now },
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

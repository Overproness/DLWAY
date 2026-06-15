import mongoose, { Schema, Document } from "mongoose";
import type { PlanType, IPlan } from "./plans";

export interface IUser extends Document {
  userId: string;
  name: string;
  email: string;
  passwordHash: string | null;
  provider: string;
  providerId: string | null;
  plan: PlanType;
  usage: {
    apiCalls: number;
    storageGb: number;
    modelsTrained: number;
    usageResetAt: Date;
  };
  activity: {
    action: string;
    at: Date;
  }[];
  connectedServices: {
    github?: { username: string; connectedAt: Date };
    google?: { email: string; connectedAt: Date };
  };
  createdAt: Date;
}

const UserSchema = new Schema<IUser>({
  userId:       { type: String, required: true, unique: true },
  name:         { type: String, required: true },
  email:        { type: String, required: true, unique: true, lowercase: true },
  passwordHash: { type: String, default: null },
  provider:     { type: String, default: "email" },
  providerId:   { type: String, default: null },
  plan:         { type: String, enum: ["free", "pro", "max"], default: "free" },
  usage: {
    apiCalls:      { type: Number, default: 0 },
    storageGb:     { type: Number, default: 0 },
    modelsTrained: { type: Number, default: 0 },
    usageResetAt:  { type: Date, default: () => new Date() },
  },
  activity: [{
    action: String,
    at:     { type: Date, default: () => new Date() },
  }],
  connectedServices: {
    github: {
      username:    String,
      connectedAt: Date,
    },
    google: {
      email:       String,
      connectedAt: Date,
    },
  },
}, { timestamps: true });

export const User =
  mongoose.models.User ?? mongoose.model<IUser>("User", UserSchema);

export const RefreshToken =
  mongoose.models.RefreshToken ??
  mongoose.model(
    "RefreshToken",
    new Schema(
      {
        token:     { type: String, required: true, unique: true },
        userId:    { type: String, required: true },
        expiresAt: { type: Date,   required: true },
      },
      { expireAfterSeconds: 0 },
    ),
  );
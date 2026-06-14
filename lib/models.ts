import mongoose, { Schema, Document } from "mongoose";

export interface IUser extends Document {
  userId: string;
  name: string;
  email: string;
  passwordHash: string | null;
  provider: string;
  providerId:  string | null;
}

export interface IRefreshToken extends Document {
  token: string;
  userId: string;
  expiresAt: Date;
}

export const User = mongoose.models.User ?? mongoose.model<IUser>("User",
  new Schema({
    userId:       { type: String, required: true, unique: true }, 
    name:         { type: String, required: true },
    email:        { type: String, required: true, unique: true, lowercase: true },
    passwordHash: { type: String, default: null },
    provider:     { type: String, default: "email" },
    providerId:   { type: String, default: null },
  })
);

export const RefreshToken = mongoose.models.RefreshToken ?? mongoose.model<IRefreshToken>("RefreshToken",
  new Schema({
    token:     { type: String, required: true, unique: true },
    userId:    { type: String, required: true },
    expiresAt: { type: Date,   required: true },
  }, { expireAfterSeconds: 0 })  // TTL index — Mongo auto-deletes expired tokens
);
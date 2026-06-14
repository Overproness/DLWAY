import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI!;

declare global {
  var _mongoose: Promise<typeof mongoose> | undefined;
}

const cached = global._mongoose ?? (global._mongoose = mongoose.connect(MONGODB_URI));

export default async function connectDB() {
  await cached;
}
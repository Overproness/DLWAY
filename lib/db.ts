import mongoose from "mongoose";

const MONGODB_URI = process.env.MONGODB_URI!;

declare global {
  var _mongoose: Promise<typeof mongoose> | undefined;
}

export default async function connectDB() {
  // A failed connect attempt used to be cached forever — every later
  // connectDB() call would await the same rejected promise with no retry
  // until the process restarted. Clearing the cache on rejection lets the
  // next call try again instead.
  if (!global._mongoose) {
    global._mongoose = mongoose.connect(MONGODB_URI).catch((err) => {
      global._mongoose = undefined;
      throw err;
    });
  }
  await global._mongoose;
}
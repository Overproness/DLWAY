import { NextResponse } from "next/server";
import { redactErrorMessage } from "./crypto";

export function externalServiceError(error: unknown, status = 500) {
  return NextResponse.json({ error: redactErrorMessage(error) }, { status });
}

export function notFound(message = "Not found") {
  return NextResponse.json({ error: message }, { status: 404 });
}

export function badRequest(message: string) {
  return NextResponse.json({ error: message }, { status: 400 });
}

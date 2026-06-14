import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const hasRefresh = req.cookies.has("dlway_refresh");
  return NextResponse.json({ authenticated: hasRefresh });
}
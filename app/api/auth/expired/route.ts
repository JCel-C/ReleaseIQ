import { NextResponse, type NextRequest } from "next/server";
import { githubConfig } from "@/lib/server/config";
import { SESSION_COOKIE } from "@/lib/server/session";

export const runtime = "nodejs";

// GET /api/auth/expired?reason=idle|max → forget the ended session and go to the login screen
export async function GET(req: NextRequest) {
  const reason = req.nextUrl.searchParams.get("reason");
  const res = NextResponse.redirect(`${githubConfig().appUrl}/signin${reason === "idle" || reason === "max" ? `?expired=${reason}` : ""}`);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}

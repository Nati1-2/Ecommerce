import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { metrics } from "@/lib/metrics";
import { requireAdmin } from "@/lib/authHelper";

function hasValidMetricsToken(req: NextRequest): boolean {
  const secret = process.env.METRICS_SECRET || process.env.CRON_SECRET;
  if (!secret) return false;
  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  if (!bearer || bearer.length !== secret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(bearer), Buffer.from(secret));
}

export async function GET(req: NextRequest) {
  if (process.env.NODE_ENV === "production" && !hasValidMetricsToken(req)) {
    const auth = await requireAdmin(req);
    if ("error" in auth) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
  }

  const body = metrics.getPrometheusFormat();
  return new NextResponse(body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

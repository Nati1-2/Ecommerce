import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { queueWorker } from "@/lib/queueWorker";
import { logger } from "@/lib/logger";

function isAuthorizedCron(req: NextRequest): boolean {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    return process.env.NODE_ENV !== "production";
  }
  const authHeader = req.headers.get("authorization") || "";
  const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
  const headerSecret = req.headers.get("x-cron-secret") || "";
  const candidate = bearer || headerSecret;
  if (!candidate || candidate.length !== cronSecret.length) return false;
  return crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(cronSecret));
}

export async function GET(req: NextRequest) {
  if (!isAuthorizedCron(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  logger.info("[VERCEL CRON] Triggering scheduled background task processing");

  // Process queued tasks
  queueWorker.enqueue("ANALYTICS_AGGREGATION", { triggeredBy: "Vercel Cron" });
  await queueWorker.processNextJob();

  return NextResponse.json({
    success: true,
    message: "Cron job executed successfully",
    timestamp: new Date().toISOString(),
  });
}

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authTokens } from "@/lib/authTokens";

const tokenSchema = z.object({
  token: z.string().max(8192).optional(),
  type: z.enum(["access", "refresh"]).default("access"),
});

export async function POST(req: NextRequest) {
  const rawBody = await req.json().catch(() => ({}));
  const input = tokenSchema.safeParse(rawBody ?? {});
  if (!input.success) return NextResponse.json({ valid: false }, { status: 400 });
  const token = input.data.token?.trim() || req.cookies.get("token")?.value?.trim() || "";
  if (!token) return NextResponse.json({ valid: false }, { status: 401 });
  try {
    const payload = input.data.type === "refresh"
      ? await authTokens.verifyRefreshToken(token)
      : await authTokens.verifyAccessToken(token);
    return NextResponse.json({ valid: Boolean(payload) }, { status: payload ? 200 : 401 });
  } catch {
    return NextResponse.json({ valid: false }, { status: 503 });
  }
}

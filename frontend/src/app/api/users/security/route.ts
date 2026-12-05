import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { safeUpdateUser, connectDB } from "@/lib/mongodb";
import { getUserFromToken } from "@/lib/authHelper";

const PASSWORD_COMPLEXITY_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,128}$/;

export async function PUT(req: NextRequest) {
  try {
    const decoded = await getUserFromToken(req);
    if (!decoded) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    const { currentPassword, newPassword } = body as { currentPassword?: unknown; newPassword?: unknown };

    if (typeof newPassword !== "string" || !PASSWORD_COMPLEXITY_REGEX.test(newPassword)) {
      return NextResponse.json(
        { error: "New password must be 8-128 characters and include uppercase, lowercase, and a number" },
        { status: 400 }
      );
    }

    await connectDB();
    const { User } = await import("@/models/User");
    const user = await User.findById(decoded.id);
    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (user.password) {
      if (typeof currentPassword !== "string" || currentPassword.length === 0) {
        return NextResponse.json({ error: "Current password is required" }, { status: 400 });
      }
      const isValid = await bcrypt.compare(currentPassword, user.password);
      if (!isValid) {
        return NextResponse.json({ error: "Current password is incorrect" }, { status: 400 });
      }
    }

    const newPasswordHash = await bcrypt.hash(newPassword, 12);
    await safeUpdateUser(decoded.id, { password: newPasswordHash });

    return NextResponse.json({
      success: true,
      message: "Password updated successfully",
    });
  } catch (error) {
    console.error("[Security Route] Password update error:", error);
    return NextResponse.json({ error: "Failed to update password" }, { status: 500 });
  }
}

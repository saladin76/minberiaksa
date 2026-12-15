import { runAfterResponse } from "@/lib/events/after-response";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyOtpCode } from "@/lib/otp";
import { dispatchEvent } from "@/lib/events/dispatch";
import { AUTH_LIMITS, checkBrake, tooManyResponse } from "@/lib/security/auth-limits";

export async function POST(req: NextRequest) {
  try {
    const { email, code, purpose = "VERIFY_EMAIL" } = await req.json();

    if (!email || !code) {
      return NextResponse.json({ error: "MISSING_FIELDS" }, { status: 400 });
    }

    if (typeof email !== "string" || typeof code !== "string") return NextResponse.json({ error: "MISSING_FIELDS" }, { status: 400 });
    const brake = checkBrake("verify-otp", email.toLowerCase().trim(), AUTH_LIMITS.verifyPerEmail);
    if (!brake.ok) return tooManyResponse(brake.retryAfterSeconds);

    const result = await verifyOtpCode(email.toLowerCase().trim(), code.trim(), purpose);

    if (!result.success) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    // Mark email as verified
    const verifiedUser = await prisma.user.update({
      where: { email: email.toLowerCase().trim() },
      data: { emailVerified: new Date() },
      select: { id: true },
    });
    runAfterResponse(() => dispatchEvent("USER_REGISTERED", { userId: verifiedUser.id }));

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[verify-otp]", err);
    return NextResponse.json({ error: "SERVER_ERROR" }, { status: 500 });
  }
}

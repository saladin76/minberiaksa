import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { isNewSignup3dsTestDonor } from "@/lib/donations/albaraka-new-signup-3ds-test";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/users/me/albaraka-new-signup-3ds-eligible
 *
 * Tells the checkout page whether to offer the test-only "3DS before the
 * first charge" flow for a new recurring signup. This is a UI convenience
 * only: the real, non-bypassable gate is the identical server-side check
 * inside `POST /api/albaraka/new-signup-3ds/initiate`, which re-derives the
 * donor's email from the database itself rather than trusting anything this
 * endpoint or the browser says.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return NextResponse.json({ eligible: false });
  const eligible = await isNewSignup3dsTestDonor(session.user.id);
  return NextResponse.json({ eligible }, { headers: { "Cache-Control": "no-store, private" } });
}

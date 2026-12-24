import { NextResponse } from "next/server";
import { issueCheckoutPass } from "@/lib/site-security/checkout-pass";

export const dynamic = "force-dynamic";

/** The signed, single-use pass a guest checkout asks for when it opens. See lib/site-security/checkout-pass.ts. */
export async function POST() {
  const headers = { "Cache-Control": "no-store" };
  try {
    return NextResponse.json({ pass: issueCheckoutPass(Date.now(), process.env.DONATION_ABUSE_HASH_SECRET || process.env.NEXTAUTH_SECRET || "") }, { headers });
  } catch {
    // Without a pass the payment goes through 3D Secure; the checkout itself still works.
    return NextResponse.json({ pass: null }, { headers });
  }
}

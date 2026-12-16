import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import { prisma } from "@/lib/prisma";
import { isCountryCode } from "@/lib/tracking/extra-pixels";

export const dynamic = "force-dynamic";

/**
 * Countries paid donations actually come from (ISO alpha-2 + paid count), most
 * donations first. Feeds the country picker of the Meta tab so a pixel is
 * assigned to a country that really donates, instead of a typed-in code.
 */
export async function GET() {
  const session = await getServerSession(authOptions);
  const denied = requireAdminOrDashboardPermission(session, "platformConnections");
  if (denied) return denied;
  try {
    const groups = await prisma.donation.groupBy({
      by: ["donorCountryCode"],
      where: { status: "PAID", donorCountryCode: { not: null } },
      _count: { _all: true },
    });
    const countries = groups
      .map((g) => ({ code: (g.donorCountryCode ?? "").trim().toUpperCase(), donations: g._count._all }))
      .filter((g) => isCountryCode(g.code))
      .sort((a, b) => b.donations - a.donations || a.code.localeCompare(b.code));
    return NextResponse.json({ ok: true, countries });
  } catch (error) {
    console.error("[tracking] donation countries failed", error);
    return NextResponse.json({ ok: false, countries: [] }, { status: 500 });
  }
}

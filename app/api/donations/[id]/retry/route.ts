import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { prisma } from "@/lib/prisma";
import {
  writeAuditLog,
  auditActorFromSiteSession,
  auditStreamForRole,
} from "@/lib/audit-log";
import { mintDonationAccessToken, donationTokenMatches } from "@/lib/donations/access-token";
import { ensureDonationRetryChainIndex } from "@/lib/donations/retry-chain-index";

/** How many rows one original order's retry chain may ever contain, in total. */
const MAX_RETRIES_PER_CHAIN = 3;

/**
 * POST /api/donations/[id]/retry
 *
 * Clones a failed (or stuck-unsettled) donation into a fresh row the donor
 * can complete checkout for. Cloning  rather than mutating the original
 * back to "PAID + paidAt=null"  keeps an audit trail of the failed attempt,
 * lets reporting count both the failed try and the successful retry, and
 * sidesteps the various provider integrity checks that bail on
 * already-FAILED rows.
 *
 * The clone:
 *   - is owned by the same donor
 *   - copies every campaign item + category item line (same amounts in the
 *     same currency)
 *   - preserves teamSupport / coverFees / fees / totalAmount
 *   - lives in the optimistic "PAID + paidAt: null" sentinel state  exactly
 *     the same as a brand-new POST /api/donations creates
 *   - is NEVER attached to the source donation's subscription (monthly
 *     retries go through the regular checkout dialog)
 *
 * Returns the new donation id; the caller picks the next-step URL based on
 * the original payment method (Stripe checkout vs PayFor 3DS).
 *
 * Auth: signed-in donor must own the donation. Guests can retry if they
 * can present the donation id (same "unguessable id = access token" model
 * the success page uses).
 */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    if (!id || !/^[a-f0-9]{24}$/i.test(id)) {
      return NextResponse.json({ error: "Donation ID required" }, { status: 400 });
    }
    const session = await getServerSession(authOptions);

    const source = await prisma.donation.findUnique({
      where: { id },
      include: { items: true, categoryItems: true },
    });
    if (!source) {
      return NextResponse.json({ error: "Donation not found" }, { status: 404 });
    }

    // Preserve owner/admin access. Anonymous callers must prove possession
    // of the original credential; a donation ID is never sufficient.
    if (session && session.user.id !== source.donorId && session.user.role !== "ADMIN") {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    if (!session) {
      const body = await req.json().catch(() => null) as { t?: unknown } | null;
      const token = typeof body?.t === "string" ? body.t : new URL(req.url).searchParams.get("t");
      if (!donationTokenMatches(source.accessToken, token)) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

    // Refuse to retry an already-paid donation  that would charge twice.
    if (source.paidAt) {
      return NextResponse.json(
        { error: "This donation has already been settled.", alreadyPaid: true },
        { status: 400 }
      );
    }

    // Monthly subscriptions can't be cleanly cloned here  the subscription
    // itself was either created at the same time or never made, and Stripe
    // owns its lifecycle. Kick those donors back to the donation dialog
    // where the subscription path is properly wired.
    if (source.subscriptionId) {
      return NextResponse.json(
        {
          error:
            "Monthly subscription retries must go through the donation dialog on the campaign page.",
          subscriptionRetry: true,
        },
        { status: 400 }
      );
    }

    /* This route creates donations too, so the channel switches and the blocked
       donors apply here exactly as they do at checkout. Without this a blocked
       donor keeps an unlimited supply of doors: every failed order they ever
       made is a root they can retry from, three rows at a time, and a closed
       PayPal or bank-transfer channel would still take retries of itself
       (vercel[bot] on PR #436). A retry is never recurring — a subscription
       retry was refused above — and `donorId` is set on every donation, guest
       checkouts included, so matching the account is enough here. */
    const retryChannelRefusal = await import("@/lib/site-security/feature-switches")
      .then((m) => m.donationChannelRefusal(req, {
        paymentMethod: String(source.paymentMethod ?? "CARD"),
        recurring: false,
        signedIn: Boolean(session?.user?.id),
      }))
      .catch(() => null);
    if (retryChannelRefusal) return retryChannelRefusal;
    const retryBlockRefusal = await import("@/lib/site-security/donor-block")
      .then((m) => m.donorBlockRefusal(req, { userId: source.donorId }))
      .catch(() => null);
    if (retryBlockRefusal) return retryBlockRefusal;

    /* Cap the chain. Each retry clones a row and hands back the clone's own
       access token, so without a ceiling one cleared Turnstile check buys
       unlimited card attempts (flagged on PR #432 while a card-testing bot was
       hitting the site). Counting depth alone is not enough: the same source
       can be asked for clone after clone, each one depth 1. So the ceiling is
       on the whole chain — every row that descends from the original order —
       which bounds it whatever shape it takes.

       A donor whose card genuinely fails has the basket restored on the
       checkout page instead (/donation-failed only reaches this route for the
       non-card rails), so a small ceiling costs real donors nothing.

       Two concurrent retries can both read the count before either writes, so
       a determined caller may get one or two past the ceiling. That is a small
       constant, not a way back to unlimited attempts, and it is not worth a
       lock on a payment path. */
    const root = source.retryRootId ?? source.id;
    await ensureDonationRetryChainIndex();
    const alreadyInChain = await prisma.donation.count({ where: { retryRootId: root } });
    if (alreadyInChain >= MAX_RETRIES_PER_CHAIN) {
      return NextResponse.json(
        { error: "This donation has been retried too many times. Please start a new donation.", code: "RETRY_LIMIT_REACHED" },
        { status: 429 },
      );
    }
    const depth = (source.retryDepth ?? 0) + 1;

    const clone = await prisma.donation.create({
      data: {
        retryOfDonationId: source.id,
        retryRootId: root,
        retryDepth: depth,
        accessToken: mintDonationAccessToken(),
        amount: source.amount,
        amountUSD: source.amountUSD ?? undefined,
        currency: source.currency,
        teamSupport: source.teamSupport,
        coverFees: source.coverFees,
        fees: source.fees,
        totalAmount: source.totalAmount,
        status: "PAID", // optimistic placeholder  webhook flips paidAt
        locale: source.locale ?? undefined,
        attribution: source.attribution
          ? (source.attribution as object as object)
          : undefined,
        donorCountryCode: source.donorCountryCode ?? undefined,
        donorId: source.donorId,
        referralId: source.referralId ?? undefined,
        paymentMethod: source.paymentMethod,
        cardDetails: null,
        items: source.items.length
          ? {
              create: source.items.map((it) => ({
                campaignId: it.campaignId,
                amount: it.amount,
                amountUSD: it.amountUSD ?? undefined,
                shareCount: it.shareCount ?? undefined,
              })),
            }
          : undefined,
        categoryItems: source.categoryItems.length
          ? {
              create: source.categoryItems.map((it) => ({
                categoryId: it.categoryId,
                amount: it.amount,
                amountUSD: it.amountUSD ?? undefined,
              })),
            }
          : undefined,
      },
    });

    if (session) {
      const actor = auditActorFromSiteSession(session);
      await writeAuditLog({
        ...actor,
        action: "DONATION_RETRY_CREATED",
        messageAr: `${actor.actorName ?? "متبرع"} أعاد محاولة تبرع بعد فشل (${source.id} → ${clone.id})`,
        messageEn: `${actor.actorName ?? "donor"} retried a failed donation (${source.id} → ${clone.id})`,
        entityType: "Donation",
        entityId: clone.id,
        metadata: { sourceDonationId: source.id },
        stream: auditStreamForRole(actor.actorRole),
      });
    }

    return NextResponse.json({
      id: clone.id,
      provider: source.provider ?? null,
      paymentMethod: source.paymentMethod,
      currency: source.currency,
      /* A PayPal retry goes straight back to PayPal, and /api/paypal/orders
         wants the clone's key from a guest. Handed to whoever may retry the
         source, who could open the clone's success page anyway. */
      accessToken: clone.accessToken,
    });
  } catch (err) {
    console.error("[donation retry] failed:", err);
    return NextResponse.json(
      { error: "Failed to create retry donation" },
      { status: 500 }
    );
  }
}

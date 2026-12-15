/**
 * Read-only: every donation still "awaiting confirmation" (PAID without paidAt), with what is needed to
 * match it against the bank / PayFor / PayPal panels. No names, emails, phones or card data are printed.
 *
 * Run from the project root on the server:
 *   DAYS=30 MIN_MINUTES=20 npx tsx scripts/report-stuck-donations.ts | tee /tmp/stuck.txt
 *
 * Flags per row:
 *   prior-fail  the same donor had a FAILED attempt in the hour before (the "failed then charged" pattern)
 *   later-paid  the same donor has a paid donation after it (so it may be a retry, not a lost payment)
 *   plan        the row belongs to a recurring plan
 */
import { PrismaClient } from "@prisma/client";

const DAYS = Number(process.env.DAYS || 30);
const MIN_MINUTES = Number(process.env.MIN_MINUTES || 20);
const prisma = new PrismaClient();

const ist = (d: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Istanbul", dateStyle: "short", timeStyle: "medium" }).format(d);
const scrub = (s: unknown) => String(s ?? "").replace(/\d{6,}/g, "#").replace(/\s+/g, " ").trim().slice(0, 50);
const age = (ms: number) => (ms >= 86_400_000 ? `${Math.floor(ms / 86_400_000)}d` : `${Math.floor(ms / 3_600_000)}h${Math.floor((ms % 3_600_000) / 60_000)}m`);

async function main() {
  const now = Date.now();
  const since = new Date(now - DAYS * 86_400_000);
  const rows = await prisma.donation.findMany({
    where: { createdAt: { gte: since } },
    select: {
      id: true, createdAt: true, paidAt: true, status: true, provider: true, paymentMethod: true, amount: true, currency: true,
      amountUSD: true, donorId: true, subscriptionId: true, providerOrderId: true, paypalOrderId: true, providerProcReturnCode: true,
      providerErrorMessage: true, reconciliationNextAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
  const stuck = rows.filter((r) => r.status === "PAID" && !r.paidAt && r.paymentMethod !== "BANK_TRANSFER" && now - r.createdAt.getTime() > MIN_MINUTES * 60_000);
  const byDonor = new Map<string, typeof rows>();
  for (const r of rows) {
    const list = byDonor.get(r.donorId) ?? [];
    list.push(r);
    byDonor.set(r.donorId, list);
  }

  console.log(`=== Stuck donations | last ${DAYS} days | older than ${MIN_MINUTES} min | ${new Date().toISOString()} ===`);
  console.log(`rows=${rows.length} stuck=${stuck.length} (times are Europe/Istanbul)\n`);

  const groups = new Map<string, typeof stuck>();
  for (const r of stuck) {
    const key = r.provider || r.paymentMethod || "unknown";
    const list = groups.get(key) ?? [];
    list.push(r);
    groups.set(key, list);
  }
  console.log("## Summary  (provider | count | total USD)");
  for (const [k, g] of groups) console.log(`${k} | ${g.length} | ${Math.round(g.reduce((s, r) => s + (r.amountUSD ?? 0), 0))}`);

  // Card providers first: those are the ones where the bank may already have taken the money.
  const order = [...groups.keys()].sort((a, b) => Number(a === "PAYPAL") - Number(b === "PAYPAL") || a.localeCompare(b));
  for (const k of order) {
    const g = groups.get(k)!;
    console.log(`\n## ${k}${k === "PAYPAL" ? "  (mostly abandoned: PayPal drops orders the donor never approved; see report-paypal-stuck.ts)" : "  (CHECK THE BANK PANEL: the donor may have been charged)"}`);
    console.log("id | created (IST) | age | amount | usd | orderId | code | message | flags | next recon check");
    for (const r of g) {
      const same = byDonor.get(r.donorId) ?? [];
      const priorFail = same.some((x) => x.id !== r.id && x.status === "FAILED" && r.createdAt.getTime() - x.createdAt.getTime() > 0 && r.createdAt.getTime() - x.createdAt.getTime() <= 3_600_000);
      const laterPaid = same.some((x) => x.id !== r.id && x.status === "PAID" && x.paidAt && x.createdAt.getTime() > r.createdAt.getTime());
      const flags = [priorFail ? "prior-fail" : "", laterPaid ? "later-paid" : "", r.subscriptionId ? "plan" : ""].filter(Boolean).join(",") || "-";
      console.log([
        r.id, ist(r.createdAt), age(now - r.createdAt.getTime()), `${r.amount} ${r.currency}`, r.amountUSD != null ? `$${Math.round(r.amountUSD)}` : "-",
        r.providerOrderId ?? r.paypalOrderId ?? "-", r.providerProcReturnCode ?? "-", scrub(r.providerErrorMessage) || "-", flags,
        r.reconciliationNextAt ? ist(r.reconciliationNextAt) : "-",
      ].join(" | "));
    }
  }
}

main().catch((e) => { console.error(e); process.exit(1); }).finally(() => prisma.$disconnect());

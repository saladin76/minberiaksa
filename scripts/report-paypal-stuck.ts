/**
 * Read-only: for every one-time PayPal donation still "awaiting confirmation" (PAID without paidAt) for more than
 * two hours, asks PayPal for the order's status (a GET; nothing is captured, voided or written) and prints
 * a summary. No payer name, email or address is read or printed.
 * Run from the project root on the server:  npx tsx scripts/report-paypal-stuck.ts
 */
import { PrismaClient } from "@prisma/client";
import { getPayPalOrder, isPayPalConfigured, PayPalError } from "@/lib/paypal";

const DAYS = Number(process.env.DAYS || 30);
const prisma = new PrismaClient();

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

async function main() {
  if (!isPayPalConfigured()) {
    console.log("PayPal is NOT configured in this environment (missing client id/secret): the sweep cannot check these orders either.");
    return;
  }
  const since = new Date(Date.now() - DAYS * 86_400_000);
  const rows = await prisma.donation.findMany({
    where: { paymentMethod: "PAYPAL", createdAt: { gte: since } },
    select: { id: true, createdAt: true, paidAt: true, status: true, amountUSD: true, paypalOrderId: true, providerRaw: true, reconciliationCheckedAt: true },
  });
  const stuck = rows.filter((r) => r.status === "PAID" && !r.paidAt && Date.now() - r.createdAt.getTime() > 2 * 3_600_000 && !obj(r.providerRaw).paypalRecurring);
  console.log(`PayPal rows last ${DAYS} days: ${rows.length}; one-time awaiting confirmation >2h: ${stuck.length}\n`);

  const byOutcome = new Map<string, { n: number; usd: number; oldestDays: number }>();
  const sample: string[] = [];
  for (const r of stuck) {
    const snapshot = obj(obj(r.providerRaw).paypalRequest);
    const orderId = r.paypalOrderId ?? (typeof snapshot.orderId === "string" ? snapshot.orderId : "");
    let outcome: string;
    if (!orderId) outcome = "NO ORDER ID on the row";
    else {
      try {
        const order = await getPayPalOrder(orderId);
        outcome = `PayPal order status=${order.status}`;
      } catch (err) {
        outcome = err instanceof PayPalError ? `PayPal error http=${err.status} issue=${err.issue ?? "-"}` : `lookup failed: ${err instanceof Error ? err.message.slice(0, 80) : "?"}`;
      }
    }
    const ageDays = Math.floor((Date.now() - r.createdAt.getTime()) / 86_400_000);
    const v = byOutcome.get(outcome) ?? { n: 0, usd: 0, oldestDays: 0 };
    v.n++; v.usd += r.amountUSD ?? 0; v.oldestDays = Math.max(v.oldestDays, ageDays);
    byOutcome.set(outcome, v);
    if (sample.length < 25) sample.push(`${r.id} | ${ageDays}d | $${(r.amountUSD ?? 0).toFixed(0)} | ${outcome}`);
  }
  console.log("## What PayPal says about the stuck orders  (outcome | count | USD | oldest age in days)");
  for (const [k, v] of [...byOutcome.entries()].sort((a, b) => b[1].n - a[1].n)) console.log(`${k} | ${v.n} | ${v.usd.toFixed(0)} | ${v.oldestDays}d`);
  console.log("\n## Sample (donation id | age | usd | outcome)");
  for (const line of sample) console.log(line);
}

main().catch((e) => { console.error("report failed:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());

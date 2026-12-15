/**
 * Read-only deep-dive on failed / stuck donations (no names, emails, phones or card data).
 * Run from the project root on the server:  DAYS=15 npx tsx scripts/report-failed-donations-deep.ts
 */
import { PrismaClient } from "@prisma/client";

const DAYS = Number(process.env.DAYS || 15);
const BIG_USD = Number(process.env.BIG_USD || 500);
const prisma = new PrismaClient();

type Row = {
  id: string; createdAt: Date; paidAt: Date | null; status: string; provider: string | null; paymentMethod: string | null;
  amountUSD: number | null; donorId: string; subscriptionId: string | null; billingReason: string | null;
  providerOrderId: string | null; providerTxnType: string | null; providerProcReturnCode: string | null;
  providerErrorMessage: string | null; paypalOrderId: string | null; providerRaw: unknown;
  reconciliationCheckedAt: Date | null; reconciliationNextAt: Date | null;
};

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const scrub = (s: unknown) => String(s ?? "").replace(/\d{6,}/g, "#").replace(/\s+/g, " ").trim().slice(0, 60);
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "-");
const hoursBetween = (a: number, b: number) => (a - b) / 3_600_000;
const median = (xs: number[]) => { if (!xs.length) return NaN; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
const bucket = <T>(m: Map<string, T[]>, k: string): T[] => { let v = m.get(k); if (!v) { v = []; m.set(k, v); } return v; };

async function main() {
  const since = new Date(Date.now() - DAYS * 86_400_000);
  const rows = (await prisma.donation.findMany({
    where: { createdAt: { gte: since } },
    select: {
      id: true, createdAt: true, paidAt: true, status: true, provider: true, paymentMethod: true, amountUSD: true,
      donorId: true, subscriptionId: true, billingReason: true, providerOrderId: true, providerTxnType: true,
      providerProcReturnCode: true, providerErrorMessage: true, paypalOrderId: true, providerRaw: true,
      reconciliationCheckedAt: true, reconciliationNextAt: true,
    },
  })) as unknown as Row[];
  const now = Date.now();
  const prov = (r: Row) => r.provider || r.paymentMethod || "unknown";
  const failed = rows.filter((r) => r.status === "FAILED");
  const stuck = rows.filter((r) => r.status === "PAID" && !r.paidAt && r.paymentMethod !== "BANK_TRANSFER" && hoursBetween(now, r.createdAt.getTime()) > 2);
  const stuckIds = new Set(stuck.map((r) => r.id));
  const paid = rows.filter((r) => r.status === "PAID" && r.paidAt);
  console.log(`=== Deep report | last ${DAYS} days | ${new Date().toISOString()} | rows=${rows.length} ===`);

  // 1. Albaraka by security mode
  const mode = (r: Row) => {
    const raw = obj(r.providerRaw);
    if (r.providerTxnType === "RecurringSale" || Object.keys(obj(raw.albarakaRecurring)).length) return "RECURRING(no-3DS)";
    const m = String(obj(raw.albarakaRequest).mode ?? "");
    return m === "3D" || m === "3DS" || String(r.providerOrderId ?? "").length === 20 ? "3D" : "2D";
  };
  const modes = ["3D", "2D", "RECURRING(no-3DS)"];
  console.log("\n## Albaraka by mode  (mode | total | paid | failed | stuck | fail%)");
  const alb = rows.filter((r) => r.provider === "ALBARAKA");
  for (const m of modes) {
    const a = alb.filter((r) => mode(r) === m);
    const f = a.filter((r) => r.status === "FAILED").length;
    const s = a.filter((r) => stuckIds.has(r.id)).length;
    console.log(`${m} | ${a.length} | ${a.filter((r) => r.paidAt && r.status === "PAID").length} | ${f} | ${s} | ${pct(f + s, a.length)}`);
  }
  console.log("\n## Albaraka top failure codes per mode  (mode | count | code | message)");
  for (const m of modes) {
    const c = new Map<string, number>();
    for (const r of alb.filter((x) => x.status === "FAILED" && mode(x) === m)) {
      const k = `${r.providerProcReturnCode ?? "-"} | ${scrub(r.providerErrorMessage)}`;
      c.set(k, (c.get(k) ?? 0) + 1);
    }
    for (const [k, n] of [...c.entries()].sort((a, b) => b[1] - a[1]).slice(0, 7)) console.log(`${m} | ${n} | ${k}`);
  }

  // 2. Recurring renewals
  console.log("\n## Failed renewals per subscription  (failedAttemptsInWindow | subscriptions | laterPaidWithin7d)");
  const bySub = new Map<string, Row[]>();
  for (const r of rows) if (r.subscriptionId && r.billingReason === "subscription_cycle") bucket(bySub, String(r.subscriptionId)).push(r);
  const hist = new Map<string, { n: number; rec: number }>();
  const gaps: number[] = [];
  for (const list of bySub.values()) {
    list.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const f = list.filter((r) => r.status === "FAILED");
    if (!f.length) continue;
    for (let i = 1; i < f.length; i++) gaps.push(hoursBetween(f[i].createdAt.getTime(), f[i - 1].createdAt.getTime()));
    const firstFail = f[0].createdAt.getTime();
    const rec = list.some((r) => r.paidAt && r.status === "PAID" && r.paidAt.getTime() > firstFail && r.paidAt.getTime() - firstFail <= 7 * 86_400_000);
    const key = f.length >= 4 ? "4+" : String(f.length);
    const v = hist.get(key) ?? { n: 0, rec: 0 };
    v.n++; if (rec) v.rec++;
    hist.set(key, v);
  }
  for (const k of ["1", "2", "3", "4+"]) { const v = hist.get(k); if (v) console.log(`${k} | ${v.n} | ${v.rec} (${pct(v.rec, v.n)})`); }
  console.log(`median hours between consecutive failed renewal attempts: ${Number.isNaN(median(gaps)) ? "n/a (no repeated attempts)" : median(gaps).toFixed(1)}`);

  // 3. Large failed / stuck, not recovered
  console.log(`\n## Failed or stuck >= $${BIG_USD} with no later successful payment by the same donor (id | age_days | provider | usd | code | message)`);
  const paidBy = new Map<string, number[]>();
  for (const r of paid) bucket(paidBy as unknown as Map<string, number[]>, String(r.donorId)).push(r.paidAt!.getTime());
  const big = [...failed, ...stuck].filter((r) => (r.amountUSD ?? 0) >= BIG_USD && !(paidBy.get(String(r.donorId)) ?? []).some((t) => t >= r.createdAt.getTime()));
  for (const r of big.sort((a, b) => (b.amountUSD ?? 0) - (a.amountUSD ?? 0)).slice(0, 30)) {
    const ageDays = Math.floor(hoursBetween(now, r.createdAt.getTime()) / 24);
    console.log(`${r.id} | ${ageDays}d | ${prov(r)} | ${(r.amountUSD ?? 0).toFixed(0)} | ${r.providerProcReturnCode ?? "-"} | ${scrub(r.providerErrorMessage) || (r.status === "PAID" ? "(stuck pending)" : "-")}`);
  }
  console.log(`(total such rows: ${big.length}, sum USD: ${big.reduce((a, r) => a + (r.amountUSD ?? 0), 0).toFixed(0)})`);

  // 4. Why are rows stuck?
  console.log("\n## Stuck rows anatomy  (provider | kind | order id? | ever checked? | next check | count)");
  const anat = new Map<string, number>();
  for (const r of stuck) {
    const raw = obj(r.providerRaw);
    const kind = raw.paypalRecurring ? "paypal-recurring-cycle" : r.subscriptionId ? `sub:${r.billingReason ?? "?"}` : "one-time";
    const hasOrder = Boolean(r.paypalOrderId || r.providerOrderId || obj(raw.paypal).orderId);
    const checked = r.reconciliationCheckedAt ? `checked ${hoursBetween(now, r.reconciliationCheckedAt.getTime()) < 24 ? "<24h" : ">24h"} ago` : "NEVER checked";
    const next = r.reconciliationNextAt ? (r.reconciliationNextAt.getTime() > now ? "future" : "due") : "unset";
    const k = `${prov(r)} | ${kind} | order=${hasOrder ? "yes" : "NO"} | ${checked} | next=${next}`;
    anat.set(k, (anat.get(k) ?? 0) + 1);
  }
  for (const [k, n] of [...anat.entries()].sort((a, b) => b[1] - a[1])) console.log(`${k} | ${n}`);

  // 5. Is there any follow-up message after a failure?
  console.log("\n## Automations wired to DONATION_FAILED  (channel | enabled)");
  const triggers = await prisma.messageTrigger.findMany({ where: { event: "DONATION_FAILED" }, select: { channel: true, enabled: true } });
  if (!triggers.length) console.log("NONE configured: donors get no message when a payment fails");
  for (const t of triggers) console.log(`${t.channel} | ${t.enabled}`);
}

main().catch((e) => { console.error("report failed:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());

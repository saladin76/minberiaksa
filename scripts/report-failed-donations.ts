/**
 * Read-only report of failed and stuck donations (no names, emails, phones or card data).
 * Run from the project root on the server:  DAYS=15 npx tsx scripts/report-failed-donations.ts
 */
/* READ-ONLY report: failed / stuck donations. No names, emails, phones or card data are printed. */
import { PrismaClient } from "@prisma/client";

const DAYS = Number(process.env.DAYS || 15);
const PENDING_AFTER_HOURS = 2;
const prisma = new PrismaClient();

const OURS = /TIMED_OUT|UNVERIFIED|SETTLEMENT|NOT_CONFIGURED|IDENTITY|PROVIDER_UNREACHABLE|UNREACHABLE|timeout|timed out|ECONN|ENOTFOUND|network|fetch failed|P20\d\d|signature|hash|session|expired session|callback/i;

const scrub = (s: unknown) => String(s ?? "").replace(/\d{6,}/g, "#").replace(/\s+/g, " ").trim().slice(0, 110);
const day = (d: Date) => d.toISOString().slice(0, 10);
const pct = (a: number, b: number) => (b ? `${((a / b) * 100).toFixed(1)}%` : "-");
const inc = <K>(m: Map<K, number>, k: K, by = 1) => m.set(k, (m.get(k) ?? 0) + by);
const top = <K>(m: Map<K, number>, n: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);

async function main() {
  const since = new Date(Date.now() - DAYS * 86_400_000);
  const rows = await prisma.donation.findMany({
    where: { createdAt: { gte: since } },
    select: {
      id: true, createdAt: true, paidAt: true, status: true, provider: true, paymentMethod: true,
      amountUSD: true, currency: true, donorId: true, subscriptionId: true, billingReason: true,
      donorCountryCode: true, locale: true, providerProcReturnCode: true, providerTxnResult: true,
      providerErrorMessage: true,
    },
  });
  const now = Date.now();
  const prov = (r: (typeof rows)[number]) => r.provider || r.paymentMethod || "unknown";
  const isBank = (r: (typeof rows)[number]) => r.paymentMethod === "BANK_TRANSFER";
  const failed = rows.filter((r) => r.status === "FAILED");
  // "PAID without paidAt" is the site's "awaiting confirmation" state. Bank transfers sit there by design.
  const pending = rows.filter((r) => r.status === "PAID" && !r.paidAt && !isBank(r) && now - r.createdAt.getTime() > PENDING_AFTER_HOURS * 3_600_000);
  const paid = rows.filter((r) => r.status === "PAID" && r.paidAt);

  console.log(`=== Failed donations report | last ${DAYS} days | generated ${new Date().toISOString()} ===`);
  console.log(`created=${rows.length} paid=${paid.length} failed=${failed.length} stuck_pending(>${PENDING_AFTER_HOURS}h, non-bank)=${pending.length}\n`);

  console.log("## By provider  (total | paid | failed | stuck | fail%  | lostUSD(failed+stuck))");
  const provs = new Set(rows.map(prov));
  for (const p of provs) {
    const all = rows.filter((r) => prov(r) === p);
    const f = failed.filter((r) => prov(r) === p), s = pending.filter((r) => prov(r) === p);
    const usd = [...f, ...s].reduce((a, r) => a + (r.amountUSD ?? 0), 0);
    console.log(`${p.padEnd(14)} ${all.length} | ${all.filter((r) => r.status === "PAID" && r.paidAt).length} | ${f.length} | ${s.length} | ${pct(f.length + s.length, all.length)} | ${usd.toFixed(0)}`);
  }

  console.log("\n## By day  (day provider total failed stuck)");
  const byDay = new Map<string, { t: number; f: number; s: number }>();
  for (const r of rows) {
    const k = `${day(r.createdAt)} ${prov(r)}`;
    const v = byDay.get(k) ?? { t: 0, f: 0, s: 0 };
    v.t++; if (r.status === "FAILED") v.f++;
    if (pending.includes(r)) v.s++;
    byDay.set(k, v);
  }
  for (const [k, v] of [...byDay.entries()].sort()) console.log(`${k} ${v.t} ${v.f} ${v.s}`);

  console.log("\n## Top failure reasons  (count | distinctDonors | USD | provider | code | txnResult | message | likely_ours?)");
  const groups = new Map<string, { n: number; donors: Set<string>; usd: number; ours: boolean }>();
  for (const r of failed) {
    const msg = scrub(r.providerErrorMessage);
    const k = `${prov(r)} | ${r.providerProcReturnCode ?? "-"} | ${r.providerTxnResult ?? "-"} | ${msg || "-"}`;
    const g = groups.get(k) ?? { n: 0, donors: new Set<string>(), usd: 0, ours: OURS.test(msg) };
    g.n++; g.donors.add(String(r.donorId)); g.usd += r.amountUSD ?? 0;
    groups.set(k, g);
  }
  for (const [k, g] of [...groups.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 25)) {
    console.log(`${g.n} | ${g.donors.size} | ${g.usd.toFixed(0)} | ${k} | ${g.ours ? "OURS?" : ""}`);
  }

  console.log("\n## Stuck pending by provider and age  (provider | 2-24h | 1-3d | 3-7d | >7d)");
  for (const p of new Set(pending.map(prov))) {
    const mine = pending.filter((r) => prov(r) === p);
    const age = (lo: number, hi: number) => mine.filter((r) => { const h = (now - r.createdAt.getTime()) / 3_600_000; return h >= lo && h < hi; }).length;
    console.log(`${p} | ${age(2, 24)} | ${age(24, 72)} | ${age(72, 168)} | ${age(168, 1e9)}`);
  }

  console.log("\n## Recovery: failed or stuck attempts whose donor later paid within 24h  (provider | attempts | recovered)");
  const paidByDonor = new Map<string, number[]>();
  for (const r of paid) { const a = paidByDonor.get(String(r.donorId)) ?? []; a.push(r.paidAt!.getTime()); paidByDonor.set(String(r.donorId), a); }
  const rec = new Map<string, { n: number; ok: number }>();
  for (const r of [...failed, ...pending]) {
    const v = rec.get(prov(r)) ?? { n: 0, ok: 0 }; v.n++;
    const t = r.createdAt.getTime();
    if ((paidByDonor.get(String(r.donorId)) ?? []).some((x) => x >= t && x - t <= 86_400_000)) v.ok++;
    rec.set(prov(r), v);
  }
  for (const [p, v] of rec) console.log(`${p} | ${v.n} | ${v.ok} (${pct(v.ok, v.n)})`);

  const slice = (title: string, key: (r: (typeof rows)[number]) => string) => {
    console.log(`\n## Fail rate by ${title}  (value | total | failed+stuck | rate)  [only groups with >=10]`);
    const t = new Map<string, number>(), f = new Map<string, number>();
    for (const r of rows) inc(t, key(r));
    for (const r of [...failed, ...pending]) inc(f, key(r));
    for (const [k, n] of top(t, 40)) if (n >= 10) console.log(`${k} | ${n} | ${f.get(k) ?? 0} | ${pct(f.get(k) ?? 0, n)}`);
  };
  slice("currency", (r) => r.currency || "?");
  slice("donor country", (r) => r.donorCountryCode || "?");
  slice("locale", (r) => r.locale || "?");
  slice("kind (one-time vs recurring)", (r) => (r.subscriptionId ? `recurring:${r.billingReason ?? "?"}` : "one-time"));

  console.log("\n## Sample ids (for tracing, newest first): FAILED");
  for (const r of failed.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime()).slice(0, 12)) console.log(`${r.id} ${r.createdAt.toISOString().slice(0, 16)} ${prov(r)} ${r.providerProcReturnCode ?? "-"} ${scrub(r.providerErrorMessage).slice(0, 50)}`);
}

main().catch((e) => { console.error("report failed:", e instanceof Error ? e.message : e); process.exitCode = 1; }).finally(() => prisma.$disconnect());

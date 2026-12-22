#!/usr/bin/env node
/**
 * Give every active free-amount project a deliberate set of quick-pick amounts
 * in each currency, instead of one USD ladder converted at the day's rate.
 *
 * Until now every live project carried `amounts: [10,25,50,100,250,500]` and an
 * empty `byCurrency`, so a Turkish donor was offered ₺515, ₺1,287, ₺2,574,
 * ₺5,147, ₺12,868, ₺25,736 — the dollar ladder multiplied by the rate. None of
 * those is a figure anyone would choose, and on the Ramadan page the currency
 * switcher was the second most-clicked element, which is what that looks like
 * from the donor's side.
 *
 * Fixed-price projects (fundraisingMode SHARES) are left alone: their unit
 * prices are real values, not multiples, and the owner set them deliberately.
 *
 *   node scripts/set-suggested-amounts.mjs            # show what would change
 *   node scripts/set-suggested-amounts.mjs --apply    # write it
 *
 * Idempotent: running it again on an already-set project changes nothing.
 */
import { createRequire } from "node:module";
import { resolve } from "node:path";

const LADDERS = {
  USD: [100, 300, 500, 700, 1000, 1500, 2000, 3000],
  TRY: [3000, 5000, 7000, 10000, 15000, 20000, 30000, 50000],
  EUR: [100, 300, 500, 700, 1000, 1500, 2000, 3000],
  GBP: [100, 300, 500, 700, 1000, 1500, 2000, 3000],
  SAR: [400, 1200, 2000, 2800, 4000, 6000, 8000, 12000],
  AED: [400, 1200, 2000, 2800, 4000, 6000, 8000, 12000],
  QAR: [400, 1200, 2000, 2800, 4000, 6000, 8000, 12000],
  CAD: [150, 450, 750, 1100, 1500, 2300, 3000, 4500],
  AUD: [150, 500, 800, 1100, 1600, 2400, 3200, 4800],
  JOD: [75, 250, 400, 550, 750, 1100, 1500, 2300],
  KWD: [30, 90, 150, 200, 300, 450, 600, 900],
  BHD: [40, 100, 200, 300, 400, 600, 800, 1200],
  OMR: [40, 100, 200, 300, 400, 600, 800, 1200],
};

/** USD is the base list; the rest are the per-currency overrides. */
const BASE = LADDERS.USD;
const BY_CURRENCY = Object.fromEntries(Object.entries(LADDERS).filter(([code]) => code !== "USD"));

/** The card shows three of `amounts`; these must stay a subset of the base. */
const CARD_PICKS = [100, 500, 1000].filter((amount) => BASE.includes(amount));

const apply = process.argv.includes("--apply");

function sameList(a, b) {
  return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => Number(v) === Number(b[i]));
}

function sameByCurrency(current) {
  const now = current && typeof current === "object" && !Array.isArray(current) ? current : {};
  const codes = Object.keys(BY_CURRENCY);
  if (Object.keys(now).length !== codes.length) return false;
  return codes.every((code) => sameList(now[code], BY_CURRENCY[code]));
}

// Prisma's client is CommonJS; reach it the way the other scripts here do.
const require = createRequire(resolve(process.cwd(), "package.json"));
// DATABASE_URL lives in the app's .env, not in the shell, so load it first.
require("@next/env").loadEnvConfig(process.cwd(), false, { info() {}, error() {} });
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient({ log: [] });

try {
  const campaigns = await prisma.campaign.findMany({
    where: { isActive: true },
    select: { id: true, title: true, fundraisingMode: true, suggestedDonations: true },
    orderBy: { title: "asc" },
  });

  const free = campaigns.filter((c) => (c.fundraisingMode ?? "AMOUNT") === "AMOUNT");
  const fixed = campaigns.length - free.length;

  console.log(`${campaigns.length} active projects — ${free.length} free-amount, ${fixed} fixed-price (left alone)\n`);

  let changed = 0;
  let already = 0;

  for (const campaign of free) {
    const current = campaign.suggestedDonations && typeof campaign.suggestedDonations === "object" ? campaign.suggestedDonations : {};
    const isSet = sameList(current.amounts, BASE) && sameByCurrency(current.byCurrency);
    if (isSet) {
      already += 1;
      continue;
    }

    const before = Array.isArray(current.amounts) && current.amounts.length ? current.amounts.join(", ") : "(site default)";
    const currencies = current.byCurrency && Object.keys(current.byCurrency).length ? Object.keys(current.byCurrency).join(",") : "none";
    console.log(`• ${String(campaign.title ?? "").trim()}`);
    console.log(`    USD now : ${before}`);
    console.log(`    USD next: ${BASE.join(", ")}`);
    console.log(`    per-currency now: ${currencies} → next: ${Object.keys(BY_CURRENCY).length} currencies`);

    if (apply) {
      await prisma.campaign.update({
        where: { id: campaign.id },
        data: {
          suggestedDonations: {
            // `defaultAmountUSD` is the admin's own prefill choice; keep whatever is there.
            ...current,
            amounts: BASE,
            byCurrency: BY_CURRENCY,
            cardAmounts: CARD_PICKS,
          },
        },
      });
    }
    changed += 1;
  }

  console.log(`\n${already} already set, ${changed} ${apply ? "updated" : "would change"}.`);
  if (!apply && changed) console.log("Nothing was written. Re-run with --apply to write it.");
} finally {
  await prisma.$disconnect();
}

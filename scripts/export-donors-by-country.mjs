#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

/**
 * One CSV per country of successful donors, ready for a Meta Custom Audience upload.
 *
 *   cd ~/minberiaksa-release-final
 *   node scripts/export-donors-by-country.mjs                 # plain CSVs (Meta hashes them in the browser)
 *   node scripts/export-donors-by-country.mjs --hash          # SHA-256 normalised, as Meta documents
 *   node scripts/export-donors-by-country.mjs --out ~/audiences --since 2026-01-01 --min 100
 *
 * A donor is "successful" when at least one of their donations is PAID with paidAt.
 * The country is the donor's most recent known country (donation snapshot, then profile).
 * Columns: email, phone, fn, ln, country, ip, value (lifetime paid USD, for value-based audiences).
 * ip is the checkout IP stored in Donation.attribution.client_ip (latest paid donation). Meta customer lists do not
 * take an IP column: leave it unmapped on upload, or drop it with --no-ip. It is never hashed.
 * All CSVs are also bundled into one donors-by-country.tar.gz (skip with --no-archive).
 * Read-only. Prints counts per country only, never a donor detail. Files are 0600 in a 0700 folder:
 * they hold personal data, so upload them and then delete them.
 */
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const option = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] ? args[i + 1] : fallback; };
const hash = flag("hash");
const withIp = !flag("no-ip");
const archive = !flag("no-archive");
const out = resolve(option("out", join(homedir(), "donor-audiences")).replace(/^~(?=$|\/)/, homedir()));
const min = Number(option("min", "1"));
const since = option("since", null);
if (since && Number.isNaN(Date.parse(since))) throw new Error("--since must be a date like 2026-01-01");

const sha = value => createHash("sha256").update(value).digest("hex");
const ipOf = value => { const v = String(value ?? "").split(",")[0].trim(); return /^[0-9a-fA-F:.]{3,45}$/.test(v) ? v : ""; };
const clean = value => String(value ?? "").trim().toLowerCase();
const phoneDigits = value => String(value ?? "").replace(/\D/g, "").replace(/^00/, "");
const country = value => { const c = String(value ?? "").trim().toUpperCase(); return /^[A-Z]{2}$/.test(c) ? c : null; };
const csv = cell => /[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;

const requireApp = createRequire(resolve(process.cwd(), "package.json"));
const { PrismaClient } = requireApp("@prisma/client");
const db = new PrismaClient({ log: [] });

try {
  const donors = new Map(); // donorId -> { value, country, at, ip, ipAt }
  let cursor;
  for (;;) {
    const rows = await db.donation.findMany({
      where: { status: "PAID", paidAt: { not: null, ...(since ? { gte: new Date(since) } : {}) }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: "asc" }, take: 1000,
      select: { id: true, donorId: true, donorCountryCode: true, paidAt: true, amountUSD: true, totalAmount: true, currency: true, attribution: true },
    });
    for (const row of rows) {
      const usd = typeof row.amountUSD === "number" && row.amountUSD > 0 ? row.amountUSD : row.currency === "USD" ? row.totalAmount : 0;
      const entry = donors.get(row.donorId) ?? { value: 0, country: null, at: 0, ip: "", ipAt: 0 };
      entry.value += Number.isFinite(usd) ? usd : 0;
      const code = country(row.donorCountryCode), at = row.paidAt.getTime();
      if (code && at >= entry.at) { entry.country = code; entry.at = at; }
      const attr = row.attribution && typeof row.attribution === "object" ? row.attribution : {};
      const ip = ipOf(attr.client_ip ?? attr.client_ip_address);
      if (ip && at >= entry.ipAt) { entry.ip = ip; entry.ipAt = at; }
      donors.set(row.donorId, entry);
    }
    if (rows.length < 1000) break;
    cursor = rows[rows.length - 1].id;
  }

  const ids = [...donors.keys()];
  const byCountry = new Map();
  let noCountry = 0, noContact = 0;
  for (let i = 0; i < ids.length; i += 500) {
    const users = await db.user.findMany({ where: { id: { in: ids.slice(i, i + 500) } }, select: { id: true, name: true, email: true, phone: true, countryCode: true } });
    for (const user of users) {
      const entry = donors.get(user.id);
      const code = entry.country ?? country(user.countryCode);
      if (!code) { noCountry++; continue; }
      const email = clean(user.email), phone = phoneDigits(user.phone);
      if (!email && !phone) { noContact++; continue; }
      const [first = "", ...rest] = String(user.name ?? "").trim().split(/\s+/);
      const fn = clean(first), ln = clean(rest.join(" "));
      const row = hash
        ? [email && sha(email), phone && sha(phone), fn && sha(fn), ln && sha(ln), sha(code.toLowerCase()), entry.ip, entry.value.toFixed(2)]
        : [email, phone, fn, ln, code, entry.ip, entry.value.toFixed(2)];
      if (!withIp) row.splice(5, 1);
      const list = byCountry.get(code) ?? [];
      list.push(row.map(csv).join(","));
      byCountry.set(code, list);
    }
  }

  mkdirSync(out, { recursive: true, mode: 0o700 });
  chmodSync(out, 0o700);
  const header = withIp ? "email,phone,fn,ln,country,ip,value" : "email,phone,fn,ln,country,value";
  const summary = [];
  for (const [code, rows] of [...byCountry].sort((a, b) => b[1].length - a[1].length)) {
    if (rows.length < min) continue;
    const file = join(out, `donors-${code}.csv`);
    writeFileSync(file, `${header}\n${rows.join("\n")}\n`, { mode: 0o600 });
    summary.push({ country: code, donors: rows.length, file });
  }
  let archiveFile = null;
  if (archive && summary.length) {
    archiveFile = join(out, "donors-by-country.tar.gz");
    execFileSync("tar", ["-czf", archiveFile, "-C", out, ...summary.map(item => `donors-${item.country}.csv`)]);
    chmodSync(archiveFile, 0o600);
  }
  console.log(JSON.stringify({ outputDir: out, archive: archiveFile, includesIp: withIp, hashed: hash, successfulDonors: ids.length, filesWritten: summary.length, skippedNoCountry: noCountry, skippedNoContact: noContact, belowMinimum: byCountry.size - summary.length, countries: summary }, null, 2));
} finally {
  await db.$disconnect();
}

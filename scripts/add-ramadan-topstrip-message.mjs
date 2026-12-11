#!/usr/bin/env node
/**
 * Adds a `ramadan` label to `Navbar.topStrip` in every locale file, for the
 * new top-strip link to the Ramadan giving-plan page (owner, 2026-12-11:
 * "add a button for it in the small header up top"). Short, nav-length
 * labels  not the page's own long title ("ramadan.title")  matching
 * "bank" / "gift" / "zakat" already there.
 *
 * `Navbar` is a shell namespace loaded on every page (i18n/locale-messages.ts
 * SHELL_NAMESPACES), unlike the `ramadan` namespace itself, which most pages
 * never load  that's why this lives under Navbar.topStrip, not ramadan.*.
 *
 * Idempotent: re-running overwrites just this one key.
 *   node scripts/add-ramadan-topstrip-message.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";

const RAMADAN = {
  ar: "جدولة رمضان", en: "Ramadan Giving", tr: "Ramazan Planı", da: "Ramadan-plan", de: "Ramadan-Plan",
  es: "Plan de Ramadán", fr: "Plan de Ramadan", hi: "रमज़ान योजना", id: "Jadwal Ramadan", it: "Piano per il Ramadan",
  ja: "ラマダーンの予定", ms: "Jadual Ramadan", nl: "Ramadan-schema", no: "Ramadan-plan", pt: "Plano de Ramadã",
  sq: "Plani i Ramazanit", sv: "Ramadan-plan", ur: "رمضان شیڈول", zh: "斋月计划",
};

const DIR = "i18n/messages";
for (const [locale, ramadan] of Object.entries(RAMADAN)) {
  const path = `${DIR}/${locale}.json`;
  const data = JSON.parse(readFileSync(path, "utf8"));
  if (!data.Navbar?.topStrip) throw new Error(`${path}: no "Navbar.topStrip" found`);
  data.Navbar.topStrip.ramadan = ramadan;
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
  console.log(`[ramadan-topstrip] ${locale}: ${ramadan}`);
}

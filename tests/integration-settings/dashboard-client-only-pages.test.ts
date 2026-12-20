import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

/**
 * These panels draw dates and country names from the browser's own ICU data, which
 * differs from the server's, so a server-drawn copy never matched and React reported
 * #418. Every one of them has to stay `ssr: false`, and the count is asserted so a
 * panel added later cannot quietly skip it.
 */
const CLIENT_ONLY: Array<{ page: string; clientOnly: string; from: RegExp; panels: number }> = [
  /* One entry since the security console landed: the page takes the console,
     and the console imports its panels directly. They are all inside a tree
     that is already browser-only, so one `ssr: false` covers the lot. */
  { page: "app/(dashboard)/dashboard/security/page.tsx", clientOnly: "app/(dashboard)/dashboard/security/ClientOnly.tsx", from: /from "\.\/ClientOnly"/, panels: 1 },
  // The gateway overrides moved here from site security, and the Saudi routing rule
  // came with them; both show country names and dates.
  { page: "app/(dashboard)/dashboard/payments/routing/page.tsx", clientOnly: "app/(dashboard)/dashboard/payments/routing/ClientOnly.tsx", from: /from "\.\/ClientOnly"/, panels: 2 },
  { page: "app/(dashboard)/dashboard/platform-connections/communication/page.tsx", clientOnly: "app/(dashboard)/dashboard/platform-connections/communication/_components/ClientOnly.tsx", from: /from "\.\/_components\/ClientOnly"/, panels: 2 },
];

test("panels that read ICU data render in the browser only (no #418 from differing ICU data)", () => {
  for (const { page, clientOnly, from, panels } of CLIENT_ONLY) {
    assert.match(fs.readFileSync(page, "utf8"), from, page + " takes its panels from ClientOnly");
    const t = fs.readFileSync(clientOnly, "utf8");
    assert.match(t, /^"use client";/, clientOnly);
    assert.equal((t.match(/ssr: false/g) ?? []).length, panels, clientOnly);
  }
});

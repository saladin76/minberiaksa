import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");
const page = () => read("app/(dashboard)/dashboard/donations/page.tsx");

/**
 * `/dashboard/donations?status=FAILED` listed every donation. The API had
 * understood the parameter all along; the page simply never read the address
 * and never passed it on, so the filtered view was the unfiltered one wearing
 * its name. Its pagination then read as a count of failures — about 52,000
 * against the real 10,305 — and that number was reported to the owner.
 *
 * So two things are pinned here: the filter reaches the query, and a narrowed
 * list says on screen that it is narrowed. The second is not decoration: a
 * filter that works silently misleads a reader exactly as the broken one did.
 */

test("the status in the address reaches the API", () => {
  const src = page();
  assert.match(src, /const searchParams = useSearchParams\(\)/);
  assert.match(src, /searchParams\.get\('status'\)\?\.trim\(\)\.toUpperCase\(\)/);
  // Sent with the rest of the query, not dropped on the floor.
  assert.match(src, /params: \{ page, limit: itemsPerPage, search: debouncedSearch \|\| undefined, status: statusFilter, hideRecoveredFailures: '1' \}/);
});

test("only the four statuses the API understands are honoured", () => {
  const src = page();
  // donationStatusWhere answers these four and null for anything else, so an
  // unknown value must not reach it looking like a filter: the page would
  // promise a narrowed list and show the whole table.
  assert.match(src, /\['FAILED', 'PAID', 'PENDING', 'RESOLVED'\]\.includes\(statusParam\)/);
  const where = read("lib/dashboard/donation-usd-revenue.ts");
  for (const status of ["RESOLVED", "PAID", "PENDING", "FAILED"]) {
    assert.match(where, new RegExp(`status === "${status}"`), `${status} is no longer understood by the API`);
  }
  // Case is normalised, so a link written ?status=failed works like FAILED.
  assert.match(src, /\.toUpperCase\(\)/);
});

test("a narrowed list says so, and offers the way back", () => {
  const src = page();
  assert.match(src, /\{statusFilter && \(/);
  assert.match(src, /data-active-status=\{statusFilter\}/);
  assert.match(src, /statusFilterLabel\[statusFilter\] \?\? statusFilter/);
  assert.match(src, /<Link href="\/dashboard\/donations"/);
  // The labels are built inside the component: dt() reads the dashboard
  // language when it is called, so a module-level table would freeze whichever
  // language happened to be current when the file was first loaded.
  const labels = src.indexOf("const statusFilterLabel");
  const component = src.indexOf("export default function DonationsPage");
  assert.ok(labels > component && component !== -1, "the labels must be built per render, inside the component");
});

test("only the newest request is allowed to speak", () => {
  const src = page();
  // Changing the filter asks for two lists at once: this effect reruns with the
  // page the reader was on, and the reset asks for page 1. Without this guard
  // the slower answer wins, and the table can show page 5 under a control that
  // reads 1. The same race was already there for the search box.
  assert.match(src, /const requestId = \+\+requestIdRef\.current;/);
  assert.match(src, /if \(requestIdRef\.current !== requestId\) return;\s*\n\s*setDonations/);
  assert.match(src, /if \(requestIdRef\.current === requestId\) setLoading\(false\)/);
});

test("the banner speaks the dashboard's language", () => {
  const en = JSON.parse(read("lib/dashboard/i18n/catalog/en.json")) as Record<string, string>;
  const tr = JSON.parse(read("lib/dashboard/i18n/catalog/tr.json")) as Record<string, string>;
  for (const phrase of ["معروض الآن:", "عرض كل التبرعات", "التبرعات الفاشلة", "المدفوعة والفاشلة"]) {
    assert.ok(en[phrase], `English missing: ${phrase}`);
    assert.ok(tr[phrase], `Turkish missing: ${phrase}`);
  }
});

test("changing the filter goes back to the first page", () => {
  const src = page();
  // Page 7 of the whole table is not page 7 of the failures; keeping the old
  // page number can land the reader on an empty page.
  assert.match(src, /setPage\(1\);\s*\n\s*\}, \[debouncedSearch, statusFilter\]\)/);
  assert.match(src, /\}, \[page, itemsPerPage, debouncedSearch, statusFilter\]\)/);
});

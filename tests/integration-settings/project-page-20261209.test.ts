import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { sharePriceFor } from "../../lib/minbar/share-price";

// The page formats through Intl with no decimals unless told otherwise (lib/minbar/money.ts); mirrored here.
const formatMoney = (value: number, currency: string, locale: string, options: Intl.NumberFormatOptions = {}) =>
  new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0, ...options }).format(value);

const read = (p: string) => fs.readFileSync(p, "utf8");

test("a project's description is shown once, in the About tab, not again under the photo", () => {
  const pd = read("components/minbar/projects/ProjectDetail.tsx");
  const hero = pd.slice(pd.indexOf('className="pd-project-summary"'), pd.indexOf('tab === "about"'));
  assert.ok(hero.length > 0);
  assert.match(hero, /<h1[^>]*>\{project\.title\}<\/h1>/);
  assert.doesNotMatch(hero, /project\.text/);
  assert.match(pd.slice(pd.indexOf('tab === "about"')), /project\.(text|description|body)/);
});

test("a seat price that is not whole after conversion shows its cents, so it agrees with the total", () => {
  const shares = { priceUSD: 15, counts: [1, 2, 3], priceByCurrency: {} } as never;
  const money = (rate: number, code: string) => (usd: number, options?: Intl.NumberFormatOptions) => formatMoney(usd * rate, code, "en", options);
  // 15 USD at 0.9207 is 13.81 EUR: the label used to say 14 while the total said 13.81.
  const eur = sharePriceFor(shares, "EUR", 0.9207, money(0.9207, "EUR"), String);
  assert.match(eur!.label, /13\.81/);
  assert.equal(eur!.usd, 15);
  // A whole price keeps its short form.
  assert.doesNotMatch(sharePriceFor(shares, "USD", 1, money(1, "USD"), String)!.label, /\./);
  assert.doesNotMatch(sharePriceFor(shares, "TRY", 40, money(40, "TRY"), String)!.label, /[.,]\d\d$/);
  // An admin's own price in the visitor's currency still wins, untouched.
  const own = sharePriceFor({ priceUSD: 15, counts: [1], priceByCurrency: { EUR: 14 } } as never, "EUR", 0.9207, money(0.9207, "EUR"), (v) => `${v} EUR`);
  assert.equal(own!.label, "14 EUR");
  // The page, the list card and the basket all take the label from this one function.
  assert.match(read("hooks/useProjectPricing.ts"), /import \{ sharePriceFor, type PriceChip \} from "@\/lib\/minbar\/share-price"/);
});

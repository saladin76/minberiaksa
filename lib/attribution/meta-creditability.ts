/**
 * Can Meta itself credit an ad for this donation?
 *
 * The dashboard attributes a donation to Meta from what the site recorded (UTM, click id). Meta
 * credits an ad only for a click in the last 7 days, and never for an automatic renewal months
 * after the click. So a donation can rightly read "from the ad" here and never appear in Ads
 * Manager. This names which case a donation is in, so the two are not compared as if equal.
 *
 * The click time is the timestamp inside `fbc` (`fb.1.<ms>.<fbclid>`), which the server restores to
 * the first sighting of the click (lib/attribution/server-click-cookie.ts). Donations recorded
 * before 2026-12-09 may carry an `fbc` rebuilt at donation time, so they can read newer than they are.
 *
 * Pure: shared by the reconciliation engine, the donation dialog and the tests.
 */
export type MetaCredit = "creditable" | "click_too_old" | "plan_renewal" | "no_click_id" | "unknown_time" | "not_meta";

export const META_CLICK_WINDOW_DAYS = 7;
const DAY_MS = 86_400_000;
const text = (source: Record<string, unknown> | null | undefined, key: string) => {
  const value = source?.[key];
  return typeof value === "string" && value.trim() ? value.trim() : "";
};

export function isMetaAttributed(attribution: Record<string, unknown> | null | undefined): boolean {
  if (!attribution) return false;
  if (text(attribution, "fbclid") || text(attribution, "fbc")) return true;
  const source = text(attribution, "utm_source").toLowerCase();
  if (/^(fb|ig|an|msg|facebook|instagram|meta)$/.test(source)) return true;
  return /facebook|instagram|meta/.test(`${text(attribution, "platform")} ${source} ${text(attribution, "site_source_name")}`.toLowerCase());
}

export function metaCreditability(attribution: Record<string, unknown> | null | undefined, paidAt: Date | string | null | undefined): { status: MetaCredit; clickAgeDays: number | null } {
  if (!isMetaAttributed(attribution)) return { status: "not_meta", clickAgeDays: null };
  // A renewal repeats the plan's sign-up attribution (lib/donations/recurring-attribution.ts).
  if (text(attribution, "attribution_origin") === "subscription_signup") return { status: "plan_renewal", clickAgeDays: null };
  const fbc = /^fb\.\d\.(\d{10,13})\./.exec(text(attribution, "fbc"));
  if (!fbc) return { status: text(attribution, "fbclid") ? "unknown_time" : "no_click_id", clickAgeDays: null };
  const paidMs = paidAt instanceof Date ? paidAt.getTime() : typeof paidAt === "string" ? Date.parse(paidAt) : NaN;
  if (!Number.isFinite(paidMs)) return { status: "unknown_time", clickAgeDays: null };
  const clickMs = Number(fbc[1].length === 10 ? `${fbc[1]}000` : fbc[1]);
  const clickAgeDays = Math.max(0, Math.round(((paidMs - clickMs) / DAY_MS) * 10) / 10);
  return { status: paidMs - clickMs <= META_CLICK_WINDOW_DAYS * DAY_MS ? "creditable" : "click_too_old", clickAgeDays };
}

/** Counted as "Meta can credit it": a click inside the window, or a click whose time is not known. */
export function countsAsCreditable(status: MetaCredit): boolean {
  return status === "creditable" || status === "unknown_time";
}

export type MetaGap = "none" | "explained" | "unexplained";
/**
 * Reads a row's gap. `reported` is what Meta recorded, `site` what the site attributes to Meta,
 * `creditable` the part of it Meta could credit at all.
 *  - explained:   Meta is short of the site's count but covers what it could credit;
 *  - unexplained: Meta recorded well under what it could credit (at least 5 at stake, under 60%).
 */
export function metaGap(reported: number, site: number, creditable: number): MetaGap {
  if (reported >= site) return "none";
  if (creditable >= 5 && reported < creditable * 0.6) return "unexplained";
  return reported >= creditable - Math.max(1, creditable * 0.15) ? "explained" : "none";
}

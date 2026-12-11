/**
 * Canonical home of the recurring-donation-plan wizard ("جدولة رمضان" / "Ramadan
 * Giving" in the nav  see `LOCALIZED_SLUGS.ramadanSchedule` in `lib/minbar/routes.ts`
 * for why the URL differs by locale). The bare `/ramadan` slug it used to live at
 * is being handed to the new, separate PDF-matching landing page; until that page
 * replaces it, `/ramadan` still serves this same wizard too; new links use this
 * route via `miaPath("ramadanSchedule", locale)` instead.
 */
export { default, generateMetadata } from "../ramadan/page";

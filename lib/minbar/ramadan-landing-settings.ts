/**
 * Settings for the new "رمضان" public landing page (dashboard → رمضان → الإعدادات),
 * distinct from the recurring-plan wizard's own settings (`ramadan-settings.ts`,
 * key "ramadan" in RecurringPageSettings). This page is a different product: a
 * one-page hero/quick-donate/30-doors/Zakat-calculators landing matching the
 * 2026-12 PDF handoff, with no real payment wiring yet (owner, 2026-12-11:
 * "ابني الواجهة بس الأول، من غير دفع فعلي").
 *
 * Kept under its own key, "ramadan-landing", in the same RecurringPageSettings
 * collection, with the same optimistic-concurrency revision guard as every
 * other settings document on this site.
 *
 * `projects` is the pool of campaigns the team has chosen to feature on this
 * page, each tagged with the region the page groups it under (the page's own
 * "القدس / غزة" filter  not the campaign's own category, which is a free
 * admin-managed slug and not a reliable region signal on its own).
 *
 * `doors` is the 30-day door→project calendar. The team links days to
 * projects themselves in the new dashboard page; `defaultDoorMapping` (in the
 * service module) fills a first, changeable, round-robin assignment from
 * `projects` so the page is never empty before the team has touched it
 * (owner, 2026-12-11: "اعمل ربط مبدئي احترافي وقابل للتغير").
 */

export type RamadanLandingRegion = "quds" | "gaza" | "both";

export type RamadanLandingProjectLink = {
  projectId: string;
  region: RamadanLandingRegion;
  /**
   * The card this project shares with others, as the team types it: the name
   * the card carries ("السلة الرمضانية"). Three projects given the same name
   * become one card with a Jerusalem / Gaza / both selector, each region
   * keeping its own price, badge and button. Empty means a card of its own,
   * which is how every project linked before this existed behaves.
   */
  group?: string;
};

export type RamadanLandingDoor = {
  day: number; // 1..30
  projectId: string | null;
};

export type RamadanLandingSettings = {
  enabled: boolean;
  projects: RamadanLandingProjectLink[];
  doors: RamadanLandingDoor[];
  quickAmounts: number[]; // USD chips on the quick-donate widget
  /** Chips an admin has set for a given currency, shown as entered rather than
   * converted. The USD list above run through the day's rate gave a Turkish
   * visitor 5,148 / 10,295 / 15,443 / 20,591 / 25,738 / 36,034 / 51,477 /
   * 77,215 / 102,954 / 154,431 lira, none of which anyone would press. Same
   * contract as `Campaign.suggestedDonations.byCurrency`: a currency with no
   * entry falls back to converting the USD list. */
  quickAmountsByCurrency: Record<string, number[]>;
  zakatFitrPerPerson: number; // USD, the pre-Ramadan default per-head amount
  /** The per-head Zakat al-Fitr an admin has set for a given currency. The
   * converted USD figure read as 515 lira a head, where the real pre-Ramadan
   * figure is a round number the committee announces. */
  zakatFitrByCurrency: Record<string, number>;
  /** Last Ramadan's giving, for the page's own stats row. Unverified until the
   * team enters real figures  the brand never invents impact numbers, so the
   * page shows these as "to be verified" while `lastYear.verified` is false. */
  lastYear: { meals: number; baskets: number; zakatFamilies: number; fitrBeneficiaries: number; verified: boolean };
};

export const RAMADAN_LANDING_DOOR_COUNT = 30;

export const DEFAULT_RAMADAN_LANDING_SETTINGS: RamadanLandingSettings = {
  enabled: false,
  projects: [],
  doors: Array.from({ length: RAMADAN_LANDING_DOOR_COUNT }, (_, i) => ({ day: i + 1, projectId: null })),
  quickAmounts: [25, 50, 100],
  quickAmountsByCurrency: {},
  zakatFitrPerPerson: 10,
  zakatFitrByCurrency: {},
  lastYear: { meals: 0, baskets: 0, zakatFamilies: 0, fitrBeneficiaries: 0, verified: false },
};

/**
 * A first, professional, changeable door→project mapping (owner, 2026-12-11):
 * round-robins the chosen projects across the 30 doors so every door has a
 * project from day one, alternating evenly rather than repeating the first
 * project 30 times. The team can relink any door afterwards in the dashboard.
 *
 * Pure and DB-free on purpose (unlike the rest of this feature's I/O, which
 * lives behind `server-only` in `ramadan-landing-settings-service.ts`) so both
 * the server page and the client dashboard  and plain unit tests  can compute
 * the same fallback mapping without a database.
 */
export function defaultDoorMapping(projects: RamadanLandingProjectLink[]): RamadanLandingDoor[] {
  return Array.from({ length: RAMADAN_LANDING_DOOR_COUNT }, (_, i) => ({
    day: i + 1,
    projectId: projects.length ? projects[i % projects.length].projectId : null,
  }));
}

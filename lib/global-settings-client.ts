/**
 * Client-side fetch + in-memory cache for /api/global-settings.
 *
 * Returns both the team-support quick-pick defaults and the payforEnabled
 * master switch in a single response. One in-flight fetch is shared across
 * all callers so opening multiple dialogs in quick succession doesn't fan
 * out into duplicate requests.
 */

import {
  parseSuggestedTeamSupport,
  type SuggestedTeamSupportConfig,
} from "./campaign/suggested-team-support";
import { parseMainGateway, type MainGateway } from "./payment-gateway";
import { parseCartUpsell, type CartUpsellConfig } from "./minbar/cart-upsell";
import { parseMinDonation, type MinDonationConfig } from "./minbar/donation-amount";

export type GlobalSettings = {
  suggestedTeamSupport: SuggestedTeamSupportConfig;
  /** The basket's "support the team" step. Default true. */
  teamSupportEnabled: boolean;
  /** The basket's cross-sell campaigns; empty means the built-in suggestions. */
  cartUpsell: CartUpsellConfig;
  /** Master switch for the PayFor gateway. Default true. */
  payforEnabled: boolean;
  payforSaudiRoutingEnabled?: boolean;
  /** Gateway handling every case PayFor doesn't take. Default "STRIPE". */
  mainGateway: MainGateway;
  /**
   * True when Albaraka is set up to collect the card on its own hosted page.
   * The checkout dialogs must then skip our card form entirely  Albaraka signs
   * the card fields into the request MAC, so a card we collect locally would
   * have to be posted to our server to be signed.
   */
  albarakaUseOOS: boolean;
  /**
   * One-time Albaraka checkout only (2026-12-14): "3D" (default) or "2D",
   * the security mode offered before the donor opts out via the checkbox.
   * Recurring/monthly Albaraka plans always use "2D" regardless of this.
   */
  albarakaDefaultVerificationMode: "2D" | "3D";
  /** False when ALBARAKA_ENC_KEY is missing, i.e. the gateway can't sign anything. */
  albarakaConfigured: boolean;
  albarakaRecurringReady?: boolean;
  /**
   * False (default): every donation line is worth at least $1. True: any
   * positive amount in the donor's currency, exactly as given.
   */
  allowAnyAmount: boolean;
  /** The floor while allowAnyAmount is off: a USD base and fixed figures per currency. */
  minDonation: MinDonationConfig;
};

let cached: GlobalSettings | null = null;
let inFlight: Promise<GlobalSettings | null> | null = null;

/** Latest cached value, or null if not yet fetched. */
export function getCachedGlobalSettings(): GlobalSettings | null {
  return cached;
}

/**
 * Fetch global settings. Cached after first call; pass `{ force: true }` to
 * bypass the cache (e.g. after an admin save).
 */
export async function fetchGlobalSettings(
  { force = false }: { force?: boolean } = {}
): Promise<GlobalSettings | null> {
  if (!force && cached) return cached;
  if (!force && inFlight) return inFlight;

  inFlight = (async () => {
    try {
      const res = await fetch("/api/global-settings", {
        credentials: "omit",
        cache: "no-store",
      });
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as
        | {
            suggestedTeamSupport?: unknown;
            teamSupportEnabled?: unknown;
            cartUpsell?: unknown;
            payforEnabled?: unknown;
            payforSaudiRoutingEnabled?: unknown;
            mainGateway?: unknown;
            albarakaUseOOS?: unknown;
            albarakaDefaultVerificationMode?: unknown;
            albarakaConfigured?: unknown;
            albarakaRecurringReady?: unknown;
            allowAnyAmount?: unknown;
            minDonation?: unknown;
          }
        | null;
      const parsed: GlobalSettings = {
        suggestedTeamSupport: parseSuggestedTeamSupport(data?.suggestedTeamSupport),
        teamSupportEnabled: data?.teamSupportEnabled !== false,
        cartUpsell: parseCartUpsell(data?.cartUpsell),
        // Treat anything that isn't an explicit `false` as enabled. This keeps
        // the donation flow working before the first record is persisted and
        // when the API response shape is incomplete for any reason.
        payforEnabled: data?.payforEnabled !== false,
        payforSaudiRoutingEnabled: data?.payforSaudiRoutingEnabled === true,
        // Anything unrecognised falls back to Stripe  the rail that always works.
        mainGateway: parseMainGateway(data?.mainGateway),
        albarakaUseOOS: data?.albarakaUseOOS === true,
        albarakaDefaultVerificationMode: data?.albarakaDefaultVerificationMode === "2D" ? "2D" : "3D",
        albarakaConfigured: data?.albarakaConfigured === true,
        albarakaRecurringReady: data?.albarakaRecurringReady === true,
        allowAnyAmount: data?.allowAnyAmount === true,
        minDonation: parseMinDonation(data?.minDonation),
      };
      cached = parsed;
      return parsed;
    } catch {
      return null;
    } finally {
      inFlight = null;
    }
  })();

  return inFlight;
}

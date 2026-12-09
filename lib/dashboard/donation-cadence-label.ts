import { dt } from "./i18n";

/** `MONTHLY` is the legacy payment kind for every recurring cadence. */
export function donationCadenceLabel(donation: { type: string; frequency?: string | null; ramadan?: boolean | null }): string {
  if (donation.type === "ONE_TIME") return dt("مرة واحدة");
  // A Ramadan schedule's charge is a Ramadan donation, never a "monthly" one (owner, 2026-12-08).
  if (donation.ramadan) return dt("جدولة رمضان");
  switch (donation.frequency) {
    case "DAILY": return dt("يومي");
    case "FRIDAY": return dt("تبرع كل جمعة");
    case "MONTHLY": return dt("شهري");
    default: return dt("تبرع دوري");
  }
}

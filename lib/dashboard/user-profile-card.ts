/** Shape used by the dashboard «عرض الملف» profile card (users list + global dialog). */
export interface UserProfileCardData {
  accountStatus?: import("./donor-account").DonorAccountStatus;
  id: string;
  name: string | null;
  email: string | null;
  image: string | null;
  role: string;
  dashboardPermissions?: string[];
  preferredLang: string | null;
  country: string | null;
  countryCode: string | null;
  countryName: string | null;
  region: string | null;
  city: string | null;
  phone: string | null;
  /** Free-form on the model; normalise with `normalizeGender` before display. */
  gender: string | null;
  /** ISO "YYYY-MM-DD" string, not a DateTime  see lib/dashboard/user-demographics.ts. */
  birthdate: string | null;
  createdAt: string;
  updatedAt: string;
  /** Set once the person used this site themselves; null for an untouched import from the old site. */
  verifiedAt?: string | null;
  totalDonationsCount: number;
  totalDonatedAmount: number;
  totalDonatedAmountUSD: number;
  lastDonationAt: string | null;
  /** First settled donation; only the summary answer carries it. */
  firstDonationAt?: string | null;
  badgeIds: string[];
  /** Microsoft Clarity user-id assigned by an admin for session replay lookup. */
  clarityId: string | null;
}

/** The user endpoint's answer as the card the donor file draws from; null when it is not a user. */
export function mapApiUserToProfileCard(data: unknown): UserProfileCardData | null {
  if (!data || typeof data !== "object") return null;
  const u = data as Record<string, unknown>;
  const id = u.id;
  if (typeof id !== "string") return null;
  return {
    id,
    name: (u.name as string | null) ?? null,
    email: (u.email as string | null) ?? null,
    image: (u.image as string | null) ?? null,
    role: typeof u.role === "string" ? u.role : "DONOR",
    dashboardPermissions: Array.isArray(u.dashboardPermissions)
      ? (u.dashboardPermissions as string[])
      : [],
    preferredLang: (u.preferredLang as string | null) ?? null,
    country: (u.country as string | null) ?? null,
    countryCode: (u.countryCode as string | null) ?? null,
    countryName: (u.countryName as string | null) ?? null,
    region: (u.region as string | null) ?? null,
    city: (u.city as string | null) ?? null,
    phone: (u.phone as string | null) ?? null,
    gender: (u.gender as string | null) ?? null,
    birthdate: (u.birthdate as string | null) ?? null,
    createdAt:
      u.createdAt instanceof Date
        ? u.createdAt.toISOString()
        : String(u.createdAt ?? ""),
    updatedAt:
      u.updatedAt instanceof Date
        ? u.updatedAt.toISOString()
        : String(u.updatedAt ?? ""),
    totalDonationsCount: typeof u.totalDonationsCount === "number" ? u.totalDonationsCount : 0,
    totalDonatedAmount: typeof u.totalDonatedAmount === "number" ? u.totalDonatedAmount : 0,
    totalDonatedAmountUSD: typeof u.totalDonatedAmountUSD === "number" ? u.totalDonatedAmountUSD : 0,
    lastDonationAt: u.lastDonationAt
      ? u.lastDonationAt instanceof Date
        ? u.lastDonationAt.toISOString()
        : String(u.lastDonationAt)
      : null,
    firstDonationAt: u.firstDonationAt ? String(u.firstDonationAt) : null,
    accountStatus: typeof u.accountStatus === "string" ? (u.accountStatus as UserProfileCardData["accountStatus"]) : undefined,
    badgeIds: Array.isArray(u.badgeIds) ? (u.badgeIds as string[]) : [],
    clarityId: (u.clarityId as string | null) ?? null,
  };
}

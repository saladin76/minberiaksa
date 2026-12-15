import type { Prisma } from "@prisma/client";

/**
 * Only the last 4 digits of the card used, never the PAN itself  `cardSummary.last4` on
 * `providerRaw` is written at charge time (Albaraka/PayFor) and nothing longer is ever kept,
 * matching the redaction this codebase already applies everywhere else to bank responses.
 * A bare "search in exact digits" match: a donor typed four digits and nothing else, Eastern
 * Arabic/Persian numerals included (the same normalization `phoneSearchTerms` below already
 * applies), and a leading mask from the card-details dialog's own "•••• 4242" display stripped
 * (claude[bot] review, 2026-12-14: an admin typing "٤٢٤٢" or pasting that masked form got no
 * match, even though the dashboard is Arabic-first and the search box itself now says so).
 */
export function cardLast4SearchTerm(search: string): string | null {
  const unmasked = search.trim().replace(/^[•*xX\s]+/, "");
  const latin = unmasked.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  return /^\d{4}$/.test(latin) ? latin : null;
}

/**
 * A phone typed the way people type one: "+60 19 380 6479", "0090 532…", "٠٥٣٢…". Stored numbers are a
 * plus sign and digits, so the search compares digits only, with and without the international "00" and the
 * local leading zero. Measured on 2026-12-07: "60193806479" found the donor, "+60193806479" and the spaced
 * form found nobody. Fewer than five digits, or any letter, is not treated as a phone.
 */
export function phoneSearchTerms(search: string): string[] {
  const latin = search.trim().replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/[۰-۹]/g, (d) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)));
  if (!/^[\d\s+().-]+$/.test(latin)) return [];
  const digits = latin.replace(/\D/g, "");
  return [...new Set([digits, digits.replace(/^00/, ""), digits.replace(/^0+/, "")])].filter((term) => term.length >= 5);
}

/** Search a donor's searchable identity fields without traversing relations. */
export function userWhereForDonorSearch(search: string): Prisma.UserWhereInput {
  const term = search.trim();
  return {
    OR: [
      { name: { contains: term, mode: "insensitive" } },
      { email: { contains: term, mode: "insensitive" } },
      { phone: { contains: term, mode: "insensitive" } },
      ...phoneSearchTerms(term).filter((digits) => digits !== term).map((digits) => ({ phone: { contains: digits } })),
    ],
  };
}

/** Search project names and their localized titles without traversing donations. */
export function campaignWhereForDonationSearch(search: string): Prisma.CampaignWhereInput {
  const term = search.trim();
  return { title: { contains: term, mode: "insensitive" } };
}

/** Search localized project titles via the translation table's scalar field. */
export function campaignTranslationWhereForDonationSearch(
  search: string,
): Prisma.CampaignTranslationWhereInput {
  return { title: { contains: search.trim(), mode: "insensitive" } };
}

/** Search category names and their localized names without traversing donations. */
export function categoryWhereForDonationSearch(search: string): Prisma.CategoryWhereInput {
  const term = search.trim();
  return { name: { contains: term, mode: "insensitive" } };
}

/** Search localized category names via the translation table's scalar field. */
export function categoryTranslationWhereForDonationSearch(
  search: string,
): Prisma.CategoryTranslationWhereInput {
  return { name: { contains: search.trim(), mode: "insensitive" } };
}

/**
 * MongoDB-safe donation filter after matching donor records by scalar fields.
 * The Donation model stores donorId as an ObjectId-backed scalar, so this
 * avoids unsupported relation filters and substring matching on ObjectIds.
 */
export function donationWhereForDonorSearch(
  donorIds: readonly string[],
  matchingDonationIds: readonly string[] = [],
): Prisma.DonationWhereInput {
  const OR: Prisma.DonationWhereInput[] = [];
  if (donorIds.length > 0) OR.push({ donorId: { in: [...donorIds] } });
  if (matchingDonationIds.length > 0) {
    OR.push(donationWhereForIds(matchingDonationIds));
  }
  return OR.length > 0 ? { OR } : { id: { in: [] } };
}

/** Filter donations from a prior lookup against a scalar donation link. */
export function donationWhereForIds(
  donationIds: readonly string[],
): Prisma.DonationWhereInput {
  return { id: { in: [...new Set(donationIds)] } };
}

/** Combine the donation IDs found through several equivalent category links. */
export function uniqueDonationIds(...groups: readonly (readonly string[])[]): string[] {
  return [...new Set(groups.flat())];
}

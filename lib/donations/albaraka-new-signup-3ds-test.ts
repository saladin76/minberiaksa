import { prisma } from "@/lib/prisma";
import { allowlistedNewSignup3dsTestEmails, isAllowlistedNewSignup3dsTestEmail } from "./albaraka-new-signup-3ds-allowlist";

/**
 * Gate for the test-only "real 3DS before the first charge" flow on brand NEW
 * daily/Friday/monthly recurring signups (see `albaraka-new-signup-charge.ts`
 * and `app/api/albaraka/new-signup-3ds/initiate/route.ts`).
 *
 * This restricts the whole feature to an explicit, env-var-driven allowlist of
 * donor emails  owner-approved, test-only, server-side. It is intentionally
 * fail-closed:
 *   - an unset or empty `ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS` means the
 *     allowlist is EMPTY, so `isNewSignup3dsTestDonor` returns false for
 *     every donor, including the site owner, and every caller of this module
 *     falls through to the existing, completely unmodified checkout path;
 *   - the only input is the donor's own authenticated session id, which is
 *     resolved to their *current* database email here  a client can send
 *     whatever it likes in a request body, but nothing from the request body
 *     is ever consulted by this function.
 *
 * Nothing in this module changes what happens for a user who is not on the
 * list: every call site in this feature must check this before doing
 * anything else, and must behave exactly like the feature does not exist
 * (same responses a build without this feature would give) when it returns
 * false.
 */

/**
 * Server-side source of truth: resolves the donor's current email from the
 * database by their session user id (never trusts an email the client might
 * send) and checks it against the allowlist.
 */
export async function isNewSignup3dsTestDonor(userId: string | null | undefined): Promise<boolean> {
  if (!userId) return false;
  if (allowlistedNewSignup3dsTestEmails().size === 0) return false; // short-circuit: skip the DB round-trip when the feature is off
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { email: true } });
  return isAllowlistedNewSignup3dsTestEmail(user?.email);
}

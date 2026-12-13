/**
 * Pure allowlist logic for the test-only "real 3DS before the first charge"
 * flow (see `albaraka-new-signup-3ds-test.ts`, which wraps this with the
 * database lookup for a session's current email). Kept dependency-free so it
 * can be unit-tested directly.
 */
export function allowlistedNewSignup3dsTestEmails(): Set<string> {
  const raw = process.env.ALBARAKA_NEW_SUB_3DS_TEST_DONOR_EMAILS || "";
  return new Set(
    raw
      .split(",")
      .map(value => value.trim().toLowerCase())
      .filter(Boolean)
  );
}

/** Pure allowlist check against an already-resolved email. */
export function isAllowlistedNewSignup3dsTestEmail(email: string | null | undefined): boolean {
  const list = allowlistedNewSignup3dsTestEmails();
  // Fail closed: an empty/unset env var disables the feature for everyone,
  // the site owner included  there is no way to reach it by accident.
  if (list.size === 0) return false;
  const normalized = (email || "").trim().toLowerCase();
  if (!normalized) return false;
  return list.has(normalized);
}

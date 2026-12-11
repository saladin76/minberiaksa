import { NextRequest, NextResponse } from "next/server";
import { listProjectsPage } from "@/lib/minbar/projects";
import { isValidLocale, DEFAULT_LOCALE } from "@/lib/locales";
import { isObjectId } from "@/lib/slug";

/**
 * One page of the public projects catalogue (`/bagislar`, `ProjectsPage.tsx`).
 *
 * Replaces loading every published project on first paint: the page still
 * renders its first `limit` rows server-side for SEO/first-byte, then "load
 * more" and switching the category chip both call this instead of slicing an
 * array that used to hold the entire catalogue. Read-only and published-only
 * (`listProjectsPage` → `findPublishedCampaignRows` filters on `isActive` and
 * excludes soft-deleted rows), so there is nothing here a visitor should not
 * already see on the page itself.
 */
export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const rawLocale = params.get("locale") ?? DEFAULT_LOCALE;
  const locale = isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;

  const limit = Math.max(1, Math.min(24, Number.parseInt(params.get("limit") ?? "", 10) || 6));
  const offset = Math.max(0, Number.parseInt(params.get("offset") ?? "", 10) || 0);
  const categoryParam = params.get("category");
  // A category id is always a real Category document's ObjectId  the "all"
  // pseudo-filter and anything else unrecognised falls back to no filter
  // rather than a Prisma cast error on a malformed id.
  const categoryId = categoryParam && isObjectId(categoryParam) ? categoryParam : undefined;

  try {
    const { items, hasMore } = await listProjectsPage(locale, { limit, offset, categoryId });
    return NextResponse.json(
      { items, hasMore, nextOffset: offset + items.length },
      { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
    );
  } catch (error) {
    console.error("[minbar] failed to load a projects page", error);
    return NextResponse.json({ error: "Failed to load projects" }, { status: 500 });
  }
}

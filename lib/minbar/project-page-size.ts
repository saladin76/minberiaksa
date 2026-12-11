/**
 * How many projects the catalogue (`/bagislar`) loads per page. Shared by the
 * server page and the client component that paginates past the first page.
 *
 * Kept in its own plain module  neither "use client" nor "server-only"
 * rather than re-exported from ProjectsPage.tsx. A "use client" module's
 * exports are meant to cross into server code only as opaque client
 * references (the component itself); a plain value export re-imported from
 * server code is not a contract Next.js's React Server Components build
 * guarantees, and can resolve to `undefined` depending on the bundler. That
 * would silently clamp the server's first page to 1 project instead of 6
 * (`listProjectsPage`'s `limit` falls back to 1 when it isn't a usable
 * number) rather than throwing, so it is worth avoiding outright.
 */
export const PAGE_SIZE = 6;

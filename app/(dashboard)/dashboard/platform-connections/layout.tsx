import { requireDashboardPagePermission } from "@/lib/dashboard/require-page-permission";

export const dynamic = "force-dynamic";

/* Server-side gate for this section. The dashboard shell only redirects in the browser, so
   without this a signed-in donor account could still have the page rendered (and its server
   queries run). The key is the one lib/dashboard/permissions.ts PATH_RULES already assigns. */
export default async function SectionLayout({ children }: { children: React.ReactNode }) {
  await requireDashboardPagePermission("platformConnections");
  return <>{children}</>;
}

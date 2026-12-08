import { requireDashboardPagePermission } from "@/lib/dashboard/require-page-permission";
import { DonorFilePage } from "@/components/dashboard/donor-file/DonorFilePage";

/** One donor's whole file on a page of its own: what they gave, what reached them, and what the team did. */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  await requireDashboardPagePermission("donors");
  return <DonorFilePage userId={(await params).id} />;
}

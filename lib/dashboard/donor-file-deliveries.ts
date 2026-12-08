import { prisma } from "@/lib/prisma";
import { fromExtendedDate } from "@/lib/communication/inbox-conversations";
import { groupMessagesByDonation, type DonationMessage } from "@/lib/dashboard/donor-file-messages";

const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const oid = (value: unknown): string | null =>
  typeof value === "string" ? value : value && typeof value === "object" && "$oid" in value ? String((value as { $oid: unknown }).$oid) : null;

/**
 * Every message the site sent this donor that names a donation, grouped by that donation.
 * The delivery log keeps the donation inside `variables.trigger`; a projection reads just that, not the whole snapshot.
 */
export async function loadDonationDeliveries(donorId: string): Promise<Map<string, DonationMessage[]>> {
  const [raw, legacy] = await Promise.all([
    prisma.communicationDelivery.findRaw({
      filter: { recipientUserId: { $oid: donorId }, "variables.trigger.donationId": { $exists: true, $ne: null } },
      options: { projection: { channel: 1, status: 1, templateName: 1, errorMessage: 1, providerMessageId: 1, createdAt: 1, "variables.trigger": 1 }, sort: { createdAt: -1 }, limit: 2000 },
    }).catch(() => []),
    prisma.sentMessage.findMany({
      where: { recipientUserId: donorId, donationId: { not: null } },
      select: { id: true, channel: true, status: true, templateName: true, errorMessage: true, providerMessageId: true, createdAt: true, donationId: true, triggerEvent: true },
      orderBy: { createdAt: "desc" }, take: 2000,
    }).catch(() => []),
  ]);
  const deliveries = ((Array.isArray(raw) ? raw : []) as unknown[]).map((value) => {
    const row = value as Record<string, unknown>;
    const trigger = ((row.variables as { trigger?: { donationId?: unknown; event?: unknown } } | null)?.trigger) ?? {};
    return {
      id: oid(row._id) ?? "", channel: String(row.channel ?? ""), status: String(row.status ?? ""),
      templateName: text(row.templateName), errorMessage: text(row.errorMessage), providerMessageId: text(row.providerMessageId),
      createdAt: fromExtendedDate(row.createdAt), donationId: oid(trigger.donationId), event: text(trigger.event),
    };
  });
  return groupMessagesByDonation(deliveries, legacy.map((row) => ({
    id: row.id, channel: String(row.channel), status: String(row.status), templateName: row.templateName, errorMessage: row.errorMessage,
    providerMessageId: row.providerMessageId, createdAt: row.createdAt.toISOString(), donationId: row.donationId, event: row.triggerEvent ? String(row.triggerEvent) : null,
  })));
}

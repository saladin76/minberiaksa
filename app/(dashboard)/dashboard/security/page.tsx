import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/dashboard/PageHeader";
import { dt } from "@/lib/dashboard/i18n";
import { SecurityConsole } from "./ClientOnly";

export const dynamic = "force-dynamic";

/**
 * Security — everything that can refuse a request, in one place.
 *
 * Four separate things decide whether a donation is taken: the emergency
 * switch, the per-channel switches, the donation guard and the blocked-donor
 * list; the access rules decide whether the site answers at all. They used to
 * be three unrelated panels stacked down one page, and the guard had no screen
 * at all. SecurityConsole.tsx explains the order they are in now.
 */
export default async function SecurityPage() {
  const session = await getServerSession(authOptions);
  if (session?.user?.role !== "ADMIN") redirect("/dashboard");
  return (
    <div className="p-4 sm:p-6">
      <PageHeader
        title={dt("الأمان")}
        description={dt("كل ما يمكنه رفض تبرع أو زيارة، في مكان واحد: إيقاف الطوارئ، مفاتيح قنوات التبرع، حارس التبرعات، المتبرعون المحظورون، وقواعد الوصول.")}
        icon={ShieldCheck}
      />
      <SecurityConsole />
    </div>
  );
}

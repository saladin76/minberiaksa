import { loadReportSubscriptions } from "@/lib/dashboard/report-subscriptions";
import { dt, withReportLanguage } from "@/lib/dashboard/report-i18n";
import { donationProviderWhere } from "@/lib/dashboard/donation-provider-filter";
import { donationSourceWhere } from "@/lib/dashboard/donation-source-filter";
import { resolveDonationRelationFilterIds } from "@/lib/dashboard/donation-relation-filters";
import { donationWhereForIds } from "@/lib/dashboard/donation-search";
import { dashboardCountryWhere, dashboardLocaleWhere } from "@/lib/dashboard/donation-location-scope";
import { accountingDateWhere } from "@/lib/dashboard/accounting-date-where";
import { dashboardDonationDateSortField } from "@/lib/dashboard/donation-ledger-date";
/**
 * GET /api/admin/donations/export
 *
 * Returns an XLSX (default) or CSV file containing every donation matching the
 * dashboard filter selection, plus a cover sheet with KPIs, per-campaign,
 * per-category, per-currency, per-country, per-referral, per-locale,
 * per-provider and per-status breakdowns sorted highest to lowest.
 *
 * Query params mirror the dashboard donation list:
 *   format=xlsx|csv (default xlsx)
 *   start, end       YYYY-MM-DD
 *   categoryId, campaignId, userId, referralId
 *   status           PAID (settled) | PENDING (قيد التأكيد) | FAILED | all
 *   locale, country
 *   subscriptionOnly true|false
 *   sortBy           date | amount
 *   sortOrder        asc | desc
 *   limit            max rows (default 20000, cap 50000)
 */

import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { donationStatusWhere } from "@/lib/dashboard/donation-usd-revenue";
import { getServerSession } from "next-auth";
import { authOptions } from "@/app/api/auth/[...nextauth]/options";
import { requireAdminOrDashboardPermission } from "@/lib/dashboard/api-auth";
import {
  buildDonationExport,
  buildContentDisposition,
  type DonationExportRow,
  type ExportFilterDescriptor,
  type ExportFormat,
} from "@/lib/dashboard/donation-export";
import { istanbulDateKeysToUtcRange } from "@/lib/admin/istanbul-calendar";
import { loadSubscriptionFrequencies } from "@/lib/dashboard/recurring-frequency-filter";
import { DASH_LOCALE_COOKIE, parseDashLocale } from "@/lib/dashboard/i18n";

async function localizedGET(request: NextRequest) {
  // Sheet names, headers and labels in the dashboard's interface language.
  try {
    const session = await getServerSession(authOptions);
    const denied = requireAdminOrDashboardPermission(session, "revenue");
    if (denied) return denied;
    const exportDenied = requireAdminOrDashboardPermission(session, "reportsExport");
    if (exportDenied) return exportDenied;

    const sp = request.nextUrl.searchParams;
    const format: ExportFormat = sp.get("format") === "csv" ? "csv" : "xlsx";
    const campaignId = sp.get("campaignId");
    const userId = sp.get("userId");
    const categoryId = sp.get("categoryId");
    const referralId = sp.get("referralId");
    const startParam = sp.get("start");
    const endParam = sp.get("end");
    const sortBy = (sp.get("sortBy") || "date") as "date" | "amount";
    const sortOrder = (sp.get("sortOrder") || "desc") as "asc" | "desc";
    const status = sp.get("status");
    const locale = sp.get("locale")?.trim() ?? null;
    const country = sp.get("country")?.trim() ?? null;
    const subscriptionOnly = sp.get("subscriptionOnly") === "true" || sp.get("subscriptionOnly") === "1";
    const donationType = sp.get("donationType");
    const limit = Math.min(parseInt(sp.get("limit") || "20000", 10) || 20000, 50000);

    const dateFilter: { gte?: Date; lte?: Date } = {};
    if (startParam && endParam) {
      const r = istanbulDateKeysToUtcRange(startParam, endParam);
      dateFilter.gte = r.startDate;
      dateFilter.lte = r.endDate;
    } else if (startParam) {
      dateFilter.gte = istanbulDateKeysToUtcRange(startParam, startParam).startDate;
    } else if (endParam) {
      dateFilter.lte = istanbulDateKeysToUtcRange(endParam, endParam).endDate;
    }

    // The report must hold the rows the dashboard list shows. The list reads several projects, categories,
    // languages or countries at once ("a,b"), files a settled donation under the day it was paid, and hides a
    // failed attempt the donor later completed; the page asks for the last two explicitly, as it does of the list.
    const accountingDates = sp.get("dateBasis") === "accounting" && Boolean(startParam && endParam);
    const hideRecoveredParam = sp.get("hideRecoveredFailures");
    const hideRecoveredFailures = hideRecoveredParam === "all" || (hideRecoveredParam === "1" && status !== "FAILED");
    const relationIds = await resolveDonationRelationFilterIds({ campaignId, categoryId });

    const baseWhere: Prisma.DonationWhereInput = {
      ...(userId && userId !== "all" && { donorId: userId }),
      ...(referralId && referralId !== "all" && { referralId }),
      ...(subscriptionOnly && { subscriptionId: { not: null } }),
      ...(donationType === "MONTHLY" && { subscriptionId: { not: null } }),
      ...(!accountingDates && Object.keys(dateFilter).length > 0 && { createdAt: dateFilter }),
    };

    const filters: Prisma.DonationWhereInput[] = [baseWhere];
    if (relationIds.campaignDonationIds) filters.push(donationWhereForIds(relationIds.campaignDonationIds));
    if (relationIds.categoryDonationIds) filters.push(donationWhereForIds(relationIds.categoryDonationIds));
    if (accountingDates) filters.push(accountingDateWhere(status, dateFilter.gte as Date, dateFilter.lte as Date) as Prisma.DonationWhereInput);
    if (hideRecoveredFailures) filters.push({ OR: [{ status: { not: "FAILED" } }, { overviewRecoveredByDonationId: null }, { overviewRecoveredByDonationId: { isSet: false } }] });
    const providerFilter = donationProviderWhere(sp.get("provider"));
    if (providerFilter) filters.push(providerFilter);
    const sourceFilter = donationSourceWhere(sp.get("source"));
    if (sourceFilter) filters.push(sourceFilter);
    // ناجح / قيد التأكيد / فاشل, as the tables show them.
    const statusWhere = donationStatusWhere(status);
    if (statusWhere) filters.push(statusWhere);
    const localeWhere = dashboardLocaleWhere(locale);
    if (localeWhere) filters.push(localeWhere as Prisma.DonationWhereInput);
    const countryWhere = dashboardCountryWhere(country);
    if (countryWhere) filters.push(countryWhere as Prisma.DonationWhereInput);
    if (donationType === "ONE_TIME") {
      filters.push({ OR: [{ subscriptionId: null }, { subscriptionId: { isSet: false } }] });
    }
    const where: Prisma.DonationWhereInput = filters.length > 1 ? { AND: filters } : baseWhere;

    const orderBy: Prisma.DonationOrderByWithRelationInput =
      { [dashboardDonationDateSortField(accountingDates ? "accounting" : null, status, sortBy)]: sortOrder };

    const rows = await prisma.donation.findMany({
      where,
      include: {
        donor: { select: { id: true, name: true, email: true, phone: true, countryCode: true } },
        items: { include: { campaign: { select: { id: true, title: true } } } },
        categoryItems: { include: { category: { select: { id: true, name: true } } } },
        referral: { select: { id: true, code: true, name: true } },
      },
      orderBy,
      take: limit,
    });

    const frequencyOf = await loadSubscriptionFrequencies(prisma, rows.map(d => d.subscriptionId).filter((id): id is string => Boolean(id)));
    const exportRows: DonationExportRow[] = rows.map((d) => {
      const teamSupport = Number(d.teamSupport ?? 0);
      const fees = Number(d.coverFees ? d.fees ?? 0 : 0);
      const total = Number(d.totalAmount ?? 0);
      // "amount" should be the donation portion only  split team support
      // and fees out so finance can run operating costs separately.
      const baseAmount = Number(d.amount ?? Math.max(0, total - teamSupport - fees));
      return {
        id: d.id,
        status: d.status,
        type: d.subscriptionId ? "MONTHLY" : "ONE_TIME",
        frequency: d.subscriptionId ? frequencyOf(d.subscriptionId) : null,
        createdAt: d.createdAt,
        paidAt: d.paidAt ?? null,
        donor: {
          id: d.donor?.id ?? null,
          name: d.donor?.name ?? null,
          email: d.donor?.email ?? null,
          phone: d.donor?.phone ?? null,
          countryCode: d.donor?.countryCode ?? null,
        },
        donorCountryCode: d.donorCountryCode ?? null,
        locale: d.locale ?? null,
        currency: d.currency,
        amount: baseAmount,
        amountUSD: d.amountUSD ?? null,
        teamSupport,
        fees,
        totalAmount: total,
        coverFees: !!d.coverFees,
        projectAllocations: [
          ...d.items.map(i => ({ id: `campaign:${i.campaign.id}`, title: i.campaign.title, amount: Number(i.amount) })),
          ...d.categoryItems.map(i => ({ id: `category:${i.category.id}`, title: i.category.name, amount: Number(i.amount) })),
        ],
        campaigns: d.items.map((i) => ({ id: i.campaign.id, title: i.campaign.title })),
        categories: d.categoryItems.map((c) => ({ id: c.category.id, name: c.category.name })),
        referral: d.referral ? { id: d.referral.id, code: d.referral.code, name: d.referral.name } : null,
        paymentMethod: d.paymentMethod ?? null,
        provider: d.provider ?? null,
        providerOrderId: d.providerOrderId ?? null,
        providerErrorMessage: d.providerErrorMessage ?? null,
        subscriptionId: d.subscriptionId ?? null,
        comment: d.comment ?? null,
        attribution: (d.attribution as Record<string, unknown> | null) ?? null,
      };
    });

    const exportFilters: ExportFilterDescriptor[] = collectFilterDescriptors({
      startParam,
      endParam,
      categoryId,
      campaignId,
      userId,
      referralId,
      status,
      locale,
      country,
      provider: sp.get("provider"),
      source: sp.get("source"),
      subscriptionOnly,
      sortBy,
      sortOrder,
      total: rows.length,
    });

    let titleSubtitle = "";
    if (startParam || endParam) {
      titleSubtitle = dt("الفترة: {0} → {1}", [startParam ?? "—", endParam ?? "—"]);
    } else {
      titleSubtitle = dt("الفترة: كل الوقت");
    }

    const subscriptions = await loadReportSubscriptions(exportRows.map(r => r.subscriptionId).filter((id): id is string => Boolean(id)));
    exportFilters.push({ label: dt("نطاق الاشتراكات"), value: dt("الاشتراكات المرتبطة بصفوف التبرعات المصدّرة؛ الحالات حالية والإجماليات طوال المدة") });
    exportFilters.push({ label: dt("أساس الفترة"), value: dt("تاريخ إنشاء التبرع؛ المبالغ المحصّلة تخص الدفعات المؤكدة ضمن النتائج المصدّرة") });
    exportFilters.push({ label: dt("حد صفوف التبرعات"), value: String(limit) });
    const out = await buildDonationExport({
      format,
      period: { start: dateFilter.gte, end: dateFilter.lte },
      title: dt("تقرير التبرعات"),
      subtitle: titleSubtitle,
      filters: exportFilters,
      donations: exportRows,
      subscriptions,
    });

    return new NextResponse(out.body as unknown as BodyInit, {
      status: 200,
      headers: {
        "Content-Type": out.contentType,
        "Content-Disposition": buildContentDisposition(out),
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    console.error("export donations:", e);
    return NextResponse.json({ error: "Export failed" }, { status: 500 });
  }
}

function collectFilterDescriptors(args: {
  startParam: string | null;
  endParam: string | null;
  categoryId: string | null;
  campaignId: string | null;
  userId: string | null;
  referralId: string | null;
  status: string | null;
  locale: string | null;
  country: string | null;
  provider: string | null;
  source: string | null;
  subscriptionOnly: boolean;
  sortBy: string;
  sortOrder: string;
  total: number;
}): ExportFilterDescriptor[] {
  const out: ExportFilterDescriptor[] = [];
  if (args.startParam || args.endParam) {
    out.push({ label: dt("الفترة"), value: `${args.startParam ?? "—"} → ${args.endParam ?? "—"}` });
  } else {
    out.push({ label: dt("الفترة"), value: dt("كل الوقت") });
  }
  if (args.categoryId && args.categoryId !== "all") out.push({ label: dt("القسم"), value: args.categoryId });
  if (args.campaignId && args.campaignId !== "all") out.push({ label: dt("الحملة"), value: args.campaignId });
  if (args.userId && args.userId !== "all") out.push({ label: dt("المتبرع"), value: args.userId });
  if (args.referralId && args.referralId !== "all") out.push({ label: dt("الإحالة"), value: args.referralId });
  if (args.status && args.status !== "all") out.push({ label: dt("الحالة"), value: args.status });
  if (args.locale && args.locale !== "all") out.push({ label: dt("اللغة"), value: args.locale });
  if (args.country && args.country !== "all") out.push({ label: dt("الدولة"), value: args.country });
  if (args.provider && args.provider !== "all") out.push({ label: dt("بوابة الدفع"), value: args.provider === "__unset" ? dt("غير محدد") : args.provider });
  if (args.source && args.source !== "all") out.push({ label: dt("مصدر التبرع"), value: args.source });
  if (args.subscriptionOnly) out.push({ label: dt("الاشتراكات فقط"), value: dt("نعم") });
  out.push({ label: dt("الفرز"), value: `${args.sortBy === "amount" ? dt("بالقيمة") : dt("بالتاريخ")} • ${args.sortOrder === "asc" ? dt("تصاعدي") : dt("تنازلي")}` });
  out.push({ label: dt("عدد العمليات"), value: String(args.total) });
  return out;
}



export async function GET(request: NextRequest) {
  const language = request.nextUrl.searchParams.get("reportLanguage") ?? parseDashLocale(request.cookies.get(DASH_LOCALE_COOKIE)?.value);
  return withReportLanguage(language, () => localizedGET(request));
}

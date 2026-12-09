"use client";

import { imageUrl } from "@/lib/minbar/image-url";
import { ProjectFilterOrderDialog } from "@/components/dashboard/ProjectFilterOrderDialog";

import { CategoryLinkedProjects } from "@/components/dashboard/CategoryLinkedProjects";
import { useSession } from "next-auth/react";
import { TranslationOverview } from "@/components/dashboard/content-editor/TranslationOverview";
import { useEffect, useState } from 'react';
import { useLocale } from 'next-intl';
import {useRouter} from 'next/navigation';
import axios from 'axios';
import { toast } from 'react-hot-toast';
import { Plus, Pencil, Trash2, Loader2, ArrowUpDown, Search, Crown, Archive, PowerOff, RotateCcw, Globe, CheckCircle2, FolderOpen } from 'lucide-react';
import { PageHeader } from '@/components/dashboard/PageHeader';
import { FilterBar } from '@/components/dashboard/FilterBar';
import { EmptyState } from '@/components/dashboard/EmptyState';
import { PageHeaderSkeleton, FilterBarSkeleton, TableSkeleton } from '@/components/dashboard/skeletons';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ReorderDialog } from './_components/ReorderDialog';
import { DashboardLocaleSwitcher } from '../_components/DashboardLocaleSwitcher';
import { CategoryCampaignPriorityDialog } from './_components/CategoryCampaignPriorityDialog';
import { ContentLocalizationAuditCard } from '../_components/ContentLocalizationAuditCard';
import { dashDir, dt, dtx } from "@/lib/dashboard/i18n";
import { ContentMetricStrip } from '@/components/dashboard/content-editor/ContentMetricStrip';

interface Category {
  id: string;
  name: string;
  description: string | null;
  image: string | null;
  campaigns: {
    id: string;
  }[];
  campaignCount?: number;
  archivedCampaignCount?: number;
  deletedCampaignCount?: number;
  linkedCampaignCount?: number;
  order: number;
  isActive: boolean;
}

const categoryProjectTotal = (category: Category) => category.linkedCampaignCount ?? (category.campaignCount ?? category.campaigns?.length ?? 0) + (category.archivedCampaignCount ?? 0);
function categoryDeleteMessage(error: unknown) {
  const data = axios.isAxiosError(error) ? error.response?.data : null;
  if (data?.code === "CATEGORY_HAS_REFERENCES") {
    const refs = data.references ?? {};
    return dt("لا يمكن الحذف: {0} مشروع قائم، {1} تبرع، {2} اشتراك، {3} ارتباط بصفحة. انقل المشاريع أو استخدم الأرشفة لحفظ السجلات المالية.", [refs.projects ?? 0, refs.donations ?? 0, refs.subscriptions ?? 0, refs.pages ?? 0]);
  }
  if (data?.code === "CATEGORY_CHANGED_RELOAD") return dt("تغير التصنيف أثناء الحذف؛ حدّث القائمة وأعد المحاولة.");
  if (axios.isAxiosError(error) && error.response?.status === 403) return dt("ليست لديك صلاحية حذف التصنيفات.");
  return dt("تعذر حذف التصنيف. أعد المحاولة أو راجع اتصال الخادم.");
}

export default function CategoriesPage() {
  const router = useRouter();
  const uiLocale = useLocale() as string;
  /* The language the table shows names in  every one the site publishes. */
  const [locale, setLocale] = useState<string>(uiLocale || 'ar');
  const [categories, setCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [sortField, setSortField] = useState<keyof Category>('name');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('asc');
  const [deleteLoading, setDeleteLoading] = useState(false);
  const [categoryToDelete, setCategoryToDelete] = useState<Category | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [campaignsFilter, setCampaignsFilter] = useState<'all' | 'with' | 'without'>('all');
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [deleteProblems, setDeleteProblems] = useState<{ id: string; name: string; message: string }[]>([]);
  const [itemsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);
  const [priorityDialog, setPriorityDialog] = useState<{ id: string; name: string } | null>(null);
  const { data: session } = useSession();
  const [linkedCategoryId, setLinkedCategoryId] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [archiveSearch, setArchiveSearch] = useState('');
  const [actionLoading, setActionLoading] = useState<string | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    description: string;
    actionLabel: string;
    actionClassName: string;
    onConfirm: () => void;
  }>({
    open: false,
    title: '',
    description: '',
    actionLabel: '',
    actionClassName: '',
    onConfirm: () => undefined,
  });

  useEffect(() => {
    fetchCategories();
  }, [locale]);

  const fetchCategories = async () => {
    try {
      // Request localized categories and counts only for performance.
      // isActiveFalse=true returns archived categories too  the dashboard
      // needs both the active table and the archive viewer.
      const payload: Category[] = [];
      let cursor: string | null = null;
      const seen = new Set<string>();
      do {
        const response: { data: { items: Category[]; hasMore: boolean; nextCursor: string | null } } = await axios.get('/api/categories/detailed', { params: { locale: locale || 'ar', counts: true, includeCampaigns: false, limit: 100, isActiveFalse: true, ...(cursor ? { cursor } : {}) } });
        payload.push(...response.data.items);
        if (response.data.hasMore && !response.data.nextCursor) throw new Error('CATEGORY_CURSOR_MISSING');
        cursor = response.data.hasMore ? response.data.nextCursor : null;
        if (cursor && seen.has(cursor)) throw new Error('CATEGORY_CURSOR_STALLED');
        if (cursor) seen.add(cursor);
      } while (cursor);

      // Normalize categories to ensure `campaigns` array exists (may be omitted for performance)
      const normalized: Category[] = payload.map((c: any) => ({
        id: c.id,
        name: c.name,
        description: c.description ?? null,
        image: c.image ?? null,
        order: c.order ?? 0,
        isActive: c.isActive !== false,
        // If full campaigns were not returned, keep an empty array and preserve the aggregate count.
        campaigns: Array.isArray(c.campaigns) ? c.campaigns : [],
        // attach a readable campaignCount for display when available
        ...(typeof c.campaignCount === 'number' ? { campaignCount: c.campaignCount } : {}),
        archivedCampaignCount: typeof c.archivedCampaignCount === 'number' ? c.archivedCampaignCount : 0,
        deletedCampaignCount: typeof c.deletedCampaignCount === 'number' ? c.deletedCampaignCount : 0,
        ...(typeof c.linkedCampaignCount === 'number' ? { linkedCampaignCount: c.linkedCampaignCount } : {}),
      }));

      setCategories(normalized);
    } catch (error) {
      console.error('Error fetching categories:', error);
      toast.error(dt("فشل في تحميل التصنيفات"));
    } finally {
      setLoading(false);
    }
  };

  const setActive = async (category: Category, nextActive: boolean) => {
    if (actionLoading) return;
    setActionLoading(category.id);
    try {
      await axios.patch(`/api/categories/${category.id}`, { isActive: nextActive });
      setCategories(prev => prev.map(c => c.id === category.id ? { ...c, isActive: nextActive } : c));
      toast.success(
        nextActive
          ? dt("تم تفعيل التصنيف دون تغيير حالة المشاريع التابعة")
          : dt("تم أرشفة التصنيف دون تغيير حالة المشاريع التابعة")
      );
    } catch (err: any) {
      const msg = axios.isAxiosError(err) ? err.response?.data?.error || err.message : dt("تعذّر تحديث حالة التصنيف");
      toast.error(typeof msg === 'string' ? msg : dt("تعذّر تحديث حالة التصنيف"));
    } finally {
      setActionLoading(null);
    }
  };

  const handleDeactivate = (category: Category) => {
    const count = categoryProjectTotal(category);
    setConfirmDialog({
      open: true,
      title: dt("تعطيل التصنيف"),
      description: count > 0
        ? dt("سيتم نقل التصنيف \"{0}\" إلى الأرشيف وإخفاؤه من قوائم التصنيفات العامة. المشاريع التابعة له ({1} مشروع) ستبقى منشورة ولن تتغير حالتها.", [category.name, count])
        : dt("سيتم نقل التصنيف \"{0}\" إلى الأرشيف وإخفاؤه من قوائم التصنيفات العامة.", [category.name]),
      actionLabel: dt("تعطيل"),
      actionClassName: 'bg-amber-600 hover:bg-amber-700 text-white',
      onConfirm: () => setActive(category, false),
    });
  };

  const handleReactivate = (category: Category) => {
    const count = categoryProjectTotal(category);
    setConfirmDialog({
      open: true,
      title: dt("إعادة تفعيل التصنيف"),
      description: count > 0
        ? dt("سيتم إعادة التصنيف \"{0}\" إلى قوائم التصنيفات العامة. المشاريع التابعة له ({1} مشروع) لن تتغير حالتها.", [category.name, count])
        : dt("سيتم إعادة التصنيف \"{0}\" إلى قوائم التصنيفات العامة.", [category.name]),
      actionLabel: dt("تفعيل"),
      actionClassName: 'bg-emerald-600 hover:bg-emerald-700 text-white',
      onConfirm: () => setActive(category, true),
    });
  };

  const handleSort = (field: keyof Category) => {
    if (sortField === field) {
      setSortDirection(sortDirection === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortDirection('asc');
    }
  };

  const handleDelete = async (category: Category) => {
    const count = categoryProjectTotal(category);
    if (count > 0) {
      toast.error(dt("لا يمكن حذف تصنيف تحتوي على مشاريع"));
      return;
    }
    setCategoryToDelete(category);
  };

  const handleBulkDelete = async () => {
    if (!window.confirm(dt("هل أنت متأكد من حذف {0} تصنيف؟", [selectedCategories.length]))) return;
    
    setDeleteLoading(true);
    setDeleteProblems([]);
    const failures: { id: string; name: string; message: string }[] = [];
    let deleted = 0;
    try {
      // Serial writes avoid competing MongoDB transactions when categories
      // share deleted projects. Keep each result, including partial success.
      for (const id of selectedCategories) {
        try { await axios.delete(`/api/categories/${id}`, { timeout: 45000 }); deleted++; }
        catch (error) { failures.push({ id, name: categories.find(c => c.id === id)?.name ?? id, message: categoryDeleteMessage(error) }); }
      }
      setDeleteProblems(failures);
      setSelectedCategories(failures.map(row => row.id));
      if (deleted) toast.success(dt("تم حذف {0} تصنيف بنجاح", [deleted]));
      if (failures.length) toast.error(dt("تعذر حذف {0} تصنيف؛ راجع الأسباب الموضحة", [failures.length]));
      await fetchCategories();
    } finally {
      setDeleteLoading(false);
    }
  };

  const confirmDelete = async () => {
    if (!categoryToDelete) return;

    setDeleteLoading(true);
    setDeleteProblems([]);
    try {
      await axios.delete(`/api/categories/${categoryToDelete.id}`, { timeout: 45000 });
      toast.success(dt("تم حذف التصنيف بنجاح"));
      setSelectedCategories(previous => previous.filter(id => id !== categoryToDelete.id));
      await fetchCategories();
    } catch (error) {
      console.error('Error deleting category:', error);
      const message = categoryDeleteMessage(error);
      setDeleteProblems([{ id: categoryToDelete.id, name: categoryToDelete.name, message }]);
      toast.error(message);
    } finally {
      setDeleteLoading(false);
      setCategoryToDelete(null);
    }
  };

  const handleSelectCategory = (categoryId: string) => {
    setSelectedCategories(prev => {
      if (prev.includes(categoryId)) {
        return prev.filter(id => id !== categoryId);
      } else {
        return [...prev, categoryId];
      }
    });
  };

  const handleSelectAllCategories = () => {
    if (selectedCategories.length === filteredCategories.length) {
      setSelectedCategories([]);
    } else {
      setSelectedCategories(filteredCategories.map(category => category.id));
    }
  };

  // Main table shows active only; archived live in the archive dialog (matches
  // the campaigns page convention).
  const activeCategories = categories.filter(c => c.isActive);
  const archivedCategories = categories.filter(c => !c.isActive);

  const filteredCategories = activeCategories.filter(category => {
    const matchesSearch =
      category.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (category.description?.toLowerCase() || '').includes(searchQuery.toLowerCase());

    const count = categoryProjectTotal(category);
    const matchesCampaignsFilter =
      campaignsFilter === 'all' ||
      (campaignsFilter === 'with' && count > 0) ||
      (campaignsFilter === 'without' && count === 0);

    return matchesSearch && matchesCampaignsFilter;
  });

  const filteredArchive = archivedCategories.filter(c => {
    if (!archiveSearch) return true;
    const q = archiveSearch.toLowerCase();
    return (
      c.name.toLowerCase().includes(q) ||
      (c.description?.toLowerCase() || '').includes(q)
    );
  });

  // Sort categories
  const sortedCategories = [...filteredCategories].sort((a, b) => {
    if (sortField === 'name') {
      return sortDirection === 'asc'
        ? a.name.localeCompare(b.name)
        : b.name.localeCompare(a.name);
    }
    return 0;
  });

  // Pagination
  const totalPages = Math.ceil(sortedCategories.length / itemsPerPage);
  const paginatedCategories = sortedCategories.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  if (loading) {
    return <LoadingSkeleton />;
  }

  return (
    <div>
      <PageHeader
        eyebrow={dt("المشاريع والتصنيفات")}
        title={dt("التصنيفات")}
        description={dt("نظّم المشاريع ضمن تصنيفات واضحة، وراجع الظهور والترجمات وترتيب المشاريع داخل كل تصنيف.")}
        icon={Globe}
        actions={
          <>
            {selectedCategories.length > 0 && (
              <Button
                variant="destructive"
                onClick={handleBulkDelete}
                disabled={deleteLoading}
                className="gap-2"
              >
                {deleteLoading && <Loader2 className="w-4 h-4 animate-spin" />}
                {dtx("حذف ({0})", [selectedCategories.length])}</Button>
            )}
            <DashboardLocaleSwitcher value={locale} onChange={setLocale} className="h-10 w-[190px]" />
            <ReorderDialog categories={categories} onReorder={fetchCategories} />
            <ProjectFilterOrderDialog locale={locale} />
            <Button
              variant="outline"
              className="gap-2 border-amber-300 text-amber-700 hover:bg-amber-50"
              onClick={() => setArchiveOpen(true)}
            >
              <Archive className="w-4 h-4" />
              {dt("أرشيف التصنيفات")}{archivedCategories.length > 0 && (
                <span className="bg-amber-100 text-amber-700 text-xs font-bold px-1.5 py-0.5 rounded-full">
                  {archivedCategories.length}
                </span>
              )}
            </Button>
            <Button
              onClick={() => router.push('/dashboard/categories/new')}
              className="bg-brand hover:bg-brand-dark gap-2"
            >
              <Plus className="w-4 h-4" />
              {dt("تصنيف جديد")}</Button>
          </>
        }
      />

      <div className="mb-4">
        <ContentMetricStrip items={[
          { label: dt("التصنيفات النشطة"), value: categories.filter((category) => category.isActive).length, detail: dt("متاحة في قوائم الموقع"), icon: CheckCircle2, tone: "green" },
          { label: dt("في الأرشيف"), value: archivedCategories.length, detail: dt("مخفية دون حذف المشاريع"), icon: Archive, tone: "slate" },
          { label: dt("بها مشاريع"), value: categories.filter((category) => Number(categoryProjectTotal(category)) > 0).length, detail: dt("تصنيفات مرتبطة بمشاريع"), icon: FolderOpen, tone: "brand" },
          { label: dt("إجمالي الارتباطات الحالية"), value: categories.reduce((sum, category) => sum + Number(categoryProjectTotal(category)), 0), detail: dt("تصنيفات مرتبطة بمشاريع"), icon: Globe, tone: "amber" },
        ]} />
      </div>
      <div className="mb-4">
        <TranslationOverview kind="categories" scopeIds={filteredCategories.map(c=>c.id)}>
          <ContentLocalizationAuditCard section="categories" />
        </TranslationOverview>
      </div>

      <div className="mb-4">

      </div>

      <FilterBar
        searchValue={searchQuery}
        onSearchChange={setSearchQuery}
        searchPlaceholder={dt("ابحث عن تصنيف...")}
      >
        <Select
          value={campaignsFilter}
          onValueChange={(value: 'all' | 'with' | 'without') => setCampaignsFilter(value)}
        >
          <SelectTrigger className="h-9 w-full sm:w-[180px]">
            <SelectValue placeholder={dt("المشاريع")} />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{dt("جميع التصنيفات")}</SelectItem>
            <SelectItem value="with">{dt("حملات بها مشاريع")}</SelectItem>
            <SelectItem value="without">{dt("حملات بدون مشاريع")}</SelectItem>
          </SelectContent>
        </Select>
      </FilterBar>

      {deleteProblems.length ? <div role="alert" className="mb-4 space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
        <p className="font-bold">{dt("تصنيفات لم يتم حذفها")}</p>
        {deleteProblems.map(row => <p key={row.id}><strong>{row.name}:</strong> {row.message}</p>)}
      </div> : null}

      <div className="rounded-lg border border-border bg-card overflow-hidden overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">
                <input
                  type="checkbox"
                  checked={filteredCategories.length > 0 && selectedCategories.length === filteredCategories.length}
                  disabled={deleteLoading}
                  onChange={handleSelectAllCategories}
                  className="rounded border-input accent-primary"
                />
              </TableHead>
              <TableHead 
                className="cursor-pointer"
                onClick={() => handleSort('name')}
              >
                <div className="flex items-center gap-2">
                  {dt("اسم التصنيف")}<ArrowUpDown className="w-4 h-4" />
                </div>
              </TableHead>
              <TableHead className="text-start">{dt("الوصف")}</TableHead>
              <TableHead className="text-start">{dt("عدد المشاريع")}</TableHead>
              <TableHead className="text-start">{dt("الصورة")}</TableHead>
              <TableHead className="text-center">{dt("الإجراءات")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>

            {paginatedCategories.map((category) => (
              <TableRow key={category.id}>
                <TableCell>
                  <input
                    type="checkbox"
                    checked={selectedCategories.includes(category.id)}
                    disabled={deleteLoading}
                    onChange={() => handleSelectCategory(category.id)}
                  className="rounded border-input accent-primary"
                />
              </TableCell>
              <TableCell className="font-medium">{category.name}</TableCell>
                <TableCell className='max-w-[300px] truncate pe-12'>{category.description || dt("لا يوجد وصف")}</TableCell>
                <TableCell><button type="button" className="underline" onClick={() => setLinkedCategoryId(category.id)} aria-label={dt("عرض المشاريع المرتبطة بالتصنيف: {0}", [category.name])}>{dt("عرض المشاريع المرتبطة")}</button> · {categoryProjectTotal(category)}{category.archivedCampaignCount ? <span className="ms-2 inline-flex rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">{dt("{0} مشاريع مؤرشفة", [category.archivedCampaignCount])}</span> : null}{category.deletedCampaignCount ? <span className="ms-2 inline-flex rounded-full bg-amber-50 px-2 py-1 text-xs text-amber-800">{dt("{0} مشاريع في المحذوفات", [category.deletedCampaignCount])}</span> : null}</TableCell>
                <TableCell>
                  {category.image ? (
                    <img
                      src={imageUrl(category.image, 40)}
                      loading="lazy"
                      alt={category.name}
                      className="w-10 h-10 rounded-lg object-cover"
                    />
                  ) : (
                    dt("لا توجد صورة")
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-center gap-2">
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => setPriorityDialog({ id: category.id, name: category.name })}
                      className="text-amber-600 hover:bg-amber-50"
                      aria-label={dt("ترتيب المشاريع داخل التصنيف: {0}", [category.name])}
                      title={dt("ترتيب المشاريع داخل التصنيف: {0}", [category.name])}
                    >
                      <Crown className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => router.push(`/dashboard/content/categories/${category.id}`)}
                      className="text-primary hover:bg-primary/10"
                      aria-label={dt("تعديل التصنيف: {0}", [category.name])}
                      title={dt("تعديل التصنيف: {0}", [category.name])}
                    >
                      <Pencil className="w-4 h-4" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDeactivate(category)}
                      className="text-amber-600 hover:bg-amber-50"
                      disabled={actionLoading === category.id}
                      aria-label={dt("أرشفة التصنيف: {0}", [category.name])}
                      title={dt("أرشفة التصنيف دون تعطيل المشاريع: {0}", [category.name])}
                    >
                      {actionLoading === category.id
                        ? <Loader2 className="w-4 h-4 animate-spin" />
                        : <PowerOff className="w-4 h-4" />}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => handleDelete(category)}
                      className="text-red-600 hover:text-red-700 hover:bg-red-50"
                      disabled={deleteLoading || categoryProjectTotal(category) > 0}
                      aria-label={dt("حذف التصنيف: {0}", [category.name])}
                      title={(categoryProjectTotal(category)) > 0
                        ? dt("لا يمكن حذف تصنيف مرتبط بمشاريع: {0}", [category.name])
                        : dt("حذف التصنيف: {0}", [category.name])}
                    >
                      <Trash2 className="w-4 h-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}

            {paginatedCategories.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="p-0">
                  <EmptyState
                    variant="inline"
                    icon={Globe}
                    title={dt("لا توجد تصنيفات")}
                    description={searchQuery || campaignsFilter !== 'all'
                      ? dt("لا توجد تصنيفات تطابق التصفية الحالية.")
                      : dt("التصنيفات تجمع المشاريع تحت مظلة واحدة. أنشئ أول تصنيف للبدء.")}
                    action={
                      <Button
                        onClick={() => router.push('/dashboard/categories/new')}
                        className="bg-brand hover:bg-brand-dark gap-2"
                      >
                        <Plus className="w-4 h-4" />
                        {dt("إضافة تصنيف جديد")}</Button>
                    }
                  />
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>

        {/* Pagination */}
        {totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 bg-white border-t">
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                disabled={currentPage === 1}
              >
                {dt("السابق")}</Button>
              <span className="text-sm text-gray-600">
                {dtx("صفحة {0} من {1}", [currentPage, totalPages])}
              </span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                disabled={currentPage === totalPages}
              >
                {dt("التالي")}</Button>
            </div>
            <div className="text-sm text-gray-600">
              {dtx("إجمالي النتائج: {0}", [sortedCategories.length])}
            </div>
          </div>
        )}
      </div>

      {priorityDialog && (
        <CategoryCampaignPriorityDialog
          open={!!priorityDialog}
          onOpenChange={(open) => { if (!open) setPriorityDialog(null); }}
          categoryId={priorityDialog.id}
          categoryName={priorityDialog.name}
        />
      )}

      {/* ── Archive viewer ── */}
      <Dialog open={archiveOpen} onOpenChange={setArchiveOpen}>
        <DialogContent className="max-w-3xl w-full max-h-[80vh] flex flex-col" dir={dashDir()}>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-amber-700">
              <Archive className="w-5 h-5" />
              {dtx("أرشيف التصنيفات المعطّلة ({0})", [archivedCategories.length])}</DialogTitle>
          </DialogHeader>

          <div className="relative mb-3">
            <Search className="absolute start-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <Input
              placeholder={dt("بحث في الأرشيف...")}
              value={archiveSearch}
              onChange={e => setArchiveSearch(e.target.value)}
              className="ps-10"
            />
          </div>

          <div className="overflow-y-auto flex-1 rounded-lg border border-border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="text-start">{dt("اسم التصنيف")}</TableHead>
                  <TableHead className="text-start">{dt("عدد المشاريع")}</TableHead>
                  <TableHead className="text-center w-40">{dt("إجراء")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredArchive.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={3} className="text-center py-10 text-muted-foreground">
                      {dt("لا توجد تصنيفات في الأرشيف")}</TableCell>
                  </TableRow>
                ) : filteredArchive.map(category => (
                  <TableRow key={category.id}>
                    <TableCell className="font-medium">{category.name}</TableCell>
                    <TableCell><button type="button" className="underline" onClick={() => setLinkedCategoryId(category.id)} aria-label={dt("عرض المشاريع المرتبطة بالتصنيف: {0}", [category.name])}>{dt("عرض المشاريع المرتبطة")}</button> · {categoryProjectTotal(category)}{category.archivedCampaignCount ? <span className="ms-2 inline-flex rounded-full bg-slate-100 px-2 py-1 text-xs text-slate-600">{dt("{0} مشاريع مؤرشفة", [category.archivedCampaignCount])}</span> : null}{category.deletedCampaignCount ? <span className="ms-2 inline-flex rounded-full bg-amber-50 px-2 py-1 text-xs text-amber-800">{dt("{0} مشاريع في المحذوفات", [category.deletedCampaignCount])}</span> : null}</TableCell>
                    <TableCell>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1.5 border-emerald-300 text-emerald-700 hover:bg-emerald-50 h-8"
                        disabled={actionLoading === category.id}
                        onClick={() => handleReactivate(category)}
                      >
                        {actionLoading === category.id
                          ? <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          : <RotateCcw className="w-3.5 h-3.5" />}
                        {dt("إعادة تفعيل")}</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>

      {linkedCategoryId && <CategoryLinkedProjects categoryId={linkedCategoryId} admin={session?.user?.role === "ADMIN"} onClose={() => setLinkedCategoryId(null)} onDeleted={() => { void fetchCategories(); }} />}

      {/* ── Activate/deactivate confirm ── */}
      <AlertDialog
        open={confirmDialog.open}
        onOpenChange={open => setConfirmDialog(d => ({ ...d, open }))}
      >
        <AlertDialogContent dir={dashDir()}>
          <AlertDialogHeader>
            <AlertDialogTitle>{confirmDialog.title}</AlertDialogTitle>
            <AlertDialogDescription>{confirmDialog.description}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="flex-row-reverse gap-2">
            <AlertDialogCancel>{dt("إلغاء")}</AlertDialogCancel>
            <AlertDialogAction
              className={confirmDialog.actionClassName}
              onClick={() => {
                setConfirmDialog(d => ({ ...d, open: false }));
                confirmDialog.onConfirm();
              }}
            >
              {actionLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : confirmDialog.actionLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={!!categoryToDelete}
        onOpenChange={() => setCategoryToDelete(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{dt("هل أنت متأكد من حذف هذه التصنيف؟")}</AlertDialogTitle>
            <AlertDialogDescription>
              {dt("سيتم حذف التصنيف نهائياً ولا يمكن التراجع عن هذا الإجراء.")} {dt("سجلات المشاريع المحذوفة وتبرعاتها ستبقى محفوظة.")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dt("إلغاء")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-red-600 hover:bg-red-700 gap-2"
              disabled={deleteLoading}
            >
              {deleteLoading && <Loader2 className="w-4 h-4 animate-spin" />}
              {dt("حذف")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

const LoadingSkeleton = () => (
  <div>
    <PageHeaderSkeleton />
    <FilterBarSkeleton />
    <TableSkeleton rows={6} columns={6} />
  </div>
);

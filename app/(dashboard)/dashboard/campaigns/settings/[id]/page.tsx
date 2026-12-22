'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useParams } from 'next/navigation';
import { useDashboardUnsavedChanges } from '@/hooks/useDashboardUnsavedChanges';
import axios from 'axios';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm, type FieldErrors } from 'react-hook-form';
import * as z from 'zod';
import { toast } from 'react-hot-toast';
import { errorMessage } from '@/lib/dashboard/client-error-message';
import { validateImageFile } from '@/lib/uploads/image-file-rules';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import WysiwygEditor from '@/app/[locale]/blog/_components/wysiwyg/wysiwyg-editor';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  FormDescription,
} from '@/components/ui/form';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command';
import { Badge } from '@/components/ui/badge';
import {
  Loader2,
  ArrowLeft,
  X,
  Upload,
  Mail,
  AlertCircle,
  Plus,
  Newspaper,
  Languages,
  CheckCircle2,
  Globe,
  Star,
  GripVertical,
  Check,
  ChevronsUpDown,
} from 'lucide-react';
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Tabs,
  TabsContent,
} from "@/components/ui/tabs";
import { format } from 'date-fns';
import { ar, enUS, fr } from 'date-fns/locale';
import { useLocale } from 'next-intl';
import {
  TRANSLATION_LOCALES,
  LocaleTabTrigger,
  isTranslationLocale,
  localeDefaults,
  localeKey,
  localeNativeLabel,
  type FormLocale,
  type TranslationLocale,
} from '../../../_components/locale-form';
import { CampaignArabicSeoFields, CampaignLocaleTabContents, CampaignLocaleTabTriggers, CampaignTranslateBar, UpdateLocaleTabs } from '../../_components/CampaignLocaleTabs';
import { UpdateMediaFields } from '../../_components/UpdateMediaFields';
import { UpdateCard } from '../../_components/UpdateCard';
import type { TranslatedLocales } from '../../../_components/AutoTranslateButton';
import {
  parseSuggestedDonations,
  type SuggestedDonationsConfig,
} from '@/lib/campaign/suggested-donations';
import {
  parseSuggestedShareCounts,
  type SuggestedShareCountsConfig,
} from '@/lib/campaign/campaign-modes';
import { EMPTY_TIPTAP_DOC_JSON, isEditorContentEmpty } from '@/lib/tiptap-empty-doc';
import {
  SuggestedDonationsSection,
  type SuggestedDonationsSectionRef,
} from '../../_components/SuggestedDonationsSection';
import {
  SuggestedShareCountsSection,
  type SuggestedShareCountsSectionRef,
} from '../../_components/SuggestedShareCountsSection';
import {
  ShareLabelsSection,
  type ShareLabelsSectionRef,
} from '../../_components/ShareLabelsSection';
import { parseShareLabels, type ShareLabelsConfig } from '@/lib/campaign/share-labels';
import { isRecommendedFrequencySetting } from "@/lib/minbar/recommended-frequency";
import { dashDir, dt, dtx } from "@/lib/dashboard/i18n";

// ✅ Enhanced schema with translations (limits aligned with DB / real data  not stricter than Prisma)
/** Fields every translation locale carries on the campaign form, as `field_locale`. */
const LOCALE_FIELDS = ['title', 'image', 'videoUrl', 'slug', 'seoTitle', 'seoDescription', 'seoKeyword', 'ogTitle', 'ogDescription', 'ogImage', 'seoNoIndex', 'faqContent'] as const;
type LocaleField = (typeof LOCALE_FIELDS)[number];
/* A mapped type rather than an index signature: zod keeps named keys in its
   inferred output and drops index signatures. */
type LocaleShape = { [K in `${LocaleField}_${TranslationLocale}`]: z.ZodOptional<z.ZodString> };
const LOCALE_SHAPE = Object.fromEntries(
  TRANSLATION_LOCALES.flatMap((locale) => LOCALE_FIELDS.map((field) => [localeKey(field, locale), z.string().optional()]))
) as LocaleShape;

/** The update dialog: a title and a plain description per locale. */
const UPDATE_LOCALE_FIELDS = ['title', 'description'] as const;
type UpdateLocaleShape = { [K in `${(typeof UPDATE_LOCALE_FIELDS)[number]}_${TranslationLocale}`]: z.ZodOptional<z.ZodString> };
const UPDATE_LOCALE_SHAPE = Object.fromEntries(
  TRANSLATION_LOCALES.flatMap((locale) => UPDATE_LOCALE_FIELDS.map((field) => [localeKey(field, locale), z.string().optional()]))
) as UpdateLocaleShape;

const formSchema = z
  .object({
  title: z.string().min(1, dt("العنوان مطلوب")).max(2000, dt("العنوان طويل جداً")),
  slug: z.string().optional(),
  seoTitle: z.string().optional(),
  seoDescription: z.string().optional(),
  seoKeyword: z.string().optional(),
  ogTitle: z.string().optional(),
  ogDescription: z.string().optional(),
  ogImage: z.string().optional(),
  seoNoIndex: z.string().optional(),
  faqContent: z.string().optional(),
  targetAmount: z.coerce.number().min(0).max(1000000),
  goalType: z.enum(['FIXED', 'OPEN']),
  fundraisingMode: z.enum(['AMOUNT', 'SHARES']),
  /* The giving dialog's recommended cadence; "monthly" is the default. */
  recommendedFrequency: z.enum(['monthly', 'friday', 'daily', 'once', 'none']),
  sharePriceUSD: z.number().min(0).max(1000000).optional(),
  // Many-to-many: the campaign can belong to multiple categories simultaneously.
  categoryIds: z.array(z.string().min(1)).min(1, dt("حمله واحدة على الأقل مطلوبة")),
  isActive: z.boolean(),
  unlisted: z.boolean(),
  images: z.array(z.string())
    .min(1, dt("صورة واحدة على الأقل مطلوبة"))
    .max(20, dt("الحد الأقصى 20 صورة")),
  videoUrl: z.string().optional(),
  currentAmount: z.coerce.number().min(0),
  /* One title / cover / video override per translation locale; English is
     required  see superRefine. */
  ...LOCALE_SHAPE,
})
  .superRefine((data, ctx) => {
    if (!data.title_en || !String(data.title_en).trim()) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'English title is required', path: ['title_en'] });
    }
    if (data.goalType === 'FIXED' && (!data.targetAmount || data.targetAmount < 1)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: dt("المبلغ المستهدف مطلوب (≥ 1) عند هدف ثابت"),
        path: ['targetAmount'],
      });
    }
    if (data.fundraisingMode === 'SHARES' && (!data.sharePriceUSD || data.sharePriceUSD <= 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: dt("سعر السهم بالدولار مطلوب لمشاريع السهوم"),
        path: ['sharePriceUSD'],
      });
    }
  });

// ✅ Update schema with translations
const updateSchema = z.object({
  title: z.string().min(1, dt("العنوان مطلوب")),
  description: z.string().min(1, dt("الوصف مطلوب")),
  videoUrl: z.string().optional(),

  // Translations
  ...UPDATE_LOCALE_SHAPE,
});

type FormValues = z.infer<typeof formSchema>;
type UpdateFormValues = z.infer<typeof updateSchema>;

function firstCampaignFormErrorMessage(errors: FieldErrors<FormValues>): string {
  const stack: unknown[] = [errors];
  while (stack.length) {
    const cur = stack.pop();
    if (!cur || typeof cur !== 'object') continue;
    const o = cur as Record<string, unknown>;
    if (typeof o.message === 'string' && o.message) return o.message;
    for (const v of Object.values(o)) {
      if (v && typeof v === 'object') stack.push(v);
    }
  }
  return dt("يرجى إكمال الحقول المطلوبة أو تصحيح القيم المرفوضة");
}

function tabForCampaignInvalidField(name: string): FormLocale {
  const m = /_([a-z]{2})$/.exec(name);
  if (m && isTranslationLocale(m[1])) return m[1];
  return 'ar';
}

interface Category {
  id: string;
  name: string;
}

interface Update {
  id: string;
  title: string;
  description: string;
  image?: string;
  videoUrl?: string;
  createdAt: string;
  translations?: {
    locale: string;
    title: string;
    description: string;
  }[];
}

const getDateLocale = (locale: string) => {
  switch (locale) {
    case 'en': return enUS;
    case 'fr': return fr;
    default: return ar;
  }
};

export default function EditCampaignPage() {
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const locale = useLocale();
  const [categories, setCategories] = useState<Category[]>([]);
  const [featuredIn, setFeaturedIn] = useState<{ id: string; title: string; slug: string; isActive: boolean }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [updates, setUpdates] = useState<Update[]>([]);
  const [isUpdateDialogOpen, setIsUpdateDialogOpen] = useState(false);
  const [isEditUpdateDialogOpen, setIsEditUpdateDialogOpen] = useState(false);
  const [selectedUpdate, setSelectedUpdate] = useState<Update | null>(null);
  const [updateLoading, setUpdateLoading] = useState(false);
  const [updateMediaBusy, setUpdateMediaBusy] = useState(false);
  const [sendUpdateAsCampaign, setSendUpdateAsCampaign] = useState(false);
  const [updateImage, setUpdateImage] = useState<string>("");
  const [activeTab, setActiveTab] = useState<FormLocale>('ar');
  const [updateActiveTab, setUpdateActiveTab] = useState<FormLocale>('ar');
  const [draggedImageIndex, setDraggedImageIndex] = useState<number | null>(null);
  const [dragOverImageIndex, setDragOverImageIndex] = useState<number | null>(null);
  const [currentAmountUnlocked, setCurrentAmountUnlocked] = useState(false);
  const [unlockDialogOpen, setUnlockDialogOpen] = useState(false);
  const [unlockConfirmText, setUnlockConfirmText] = useState('');
  const [originalCurrentAmount, setOriginalCurrentAmount] = useState<number>(0);
  const CURRENT_AMOUNT_UNLOCK_PHRASE = dt("أؤكد تعديل المبلغ");
  const [suggestedSeed, setSuggestedSeed] = useState<
    SuggestedDonationsConfig | undefined
  >(undefined);
  const [shareCountsSeed, setShareCountsSeed] = useState<
    SuggestedShareCountsConfig | undefined
  >(undefined);
  const [shareLabelsSeed, setShareLabelsSeed] = useState<ShareLabelsConfig | null | undefined>(undefined);
  const suggestedDonationsRef = useRef<SuggestedDonationsSectionRef>(null);
  const suggestedShareCountsRef = useRef<SuggestedShareCountsSectionRef>(null);
  const shareLabelsRef = useRef<ShareLabelsSectionRef>(null);

  const [descriptionAr, setDescriptionAr] = useState<string | null>(null);
  /* Tiptap JSON per translation locale; Arabic stays in its own state above. */
  const [descriptions, setDescriptions] = useState<Record<string, string | null>>({});
  // Translation requests may finish after editors changed; always check live rich drafts.
  const descriptionsRef = useRef(descriptions);
  descriptionsRef.current = descriptions;
  const setDescription = (locale: TranslationLocale, json: string | null) => {
    descriptionsRef.current = { ...descriptionsRef.current, [locale]: json };
    setDescriptions(descriptionsRef.current);
  };
  /* Bumped after a bulk machine translation so the uncontrolled editors remount. */
  const [editorVersion, setEditorVersion] = useState(0);

  const editorClassName = "w-full border border-stone-200 rounded-md bg-white [&_.ProseMirror]:min-h-[150px] [&_.ProseMirror]:p-4 [&_.ProseMirror]:focus:outline-none";

  const parseEditorContent = (json: string | null) => {
    if (!json) return { type: "doc", content: [{ type: "paragraph" }] };
    const trimmed = json.trim();
    if (trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed.type === 'doc') return parsed;
      } catch {}
    }
    return { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: json }] }] };
  };

  const isDescEmpty = isEditorContentEmpty;

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      slug: '',
      seoTitle: '',
      seoDescription: '',
      seoKeyword: '',
      ogTitle: '',
      ogDescription: '',
      ogImage: '',
      seoNoIndex: 'false',
      faqContent: '[]',
      targetAmount: 0,
      goalType: 'FIXED',
      fundraisingMode: 'AMOUNT',
      sharePriceUSD: 0,
      currentAmount: 0,
      categoryIds: [],
      isActive: true,
      unlisted: false,
      recommendedFrequency: 'monthly',
      images: [],
      videoUrl: '',
      ...localeDefaults(LOCALE_FIELDS),
    },
  });

  // Nineteen languages of typing must not be lost to one press on the side menu.
  useDashboardUnsavedChanges(form.formState.isDirty);

  const updateForm = useForm<UpdateFormValues>({
    resolver: zodResolver(updateSchema),
    defaultValues: {
      title: '',
      description: '',
      videoUrl: '',
      ...localeDefaults(UPDATE_LOCALE_FIELDS),
    }
  });

  useEffect(() => {
    const fetchData = async () => {
      if (!params?.id) return;

      try {
        // `fresh=1` opts this read out of the 5-minute shared cache the public
        // campaign page relies on  the editor must always load what was last
        // saved, not a CDN copy from before the save.
        //
        // The translations call used to run only after these two resolved, for
        // no reason: it depends on neither. Three round trips became one wait.
        const [campaignRes, categoriesRes, allTranslationsRes] = await Promise.all([
          // Always the Arabic source, never the dashboard's UI language: this
          // response fills the Arabic tab (other locales come from /translations),
          // so a Turkish or English dashboard used to load  and then save  its
          // translation over the Arabic title and description.
          axios.get(`/api/campaigns/${params.id}`, {
            params: { fresh: 1 },
            headers: { 'x-locale': 'ar' },
          }),
          axios.get('/api/categories', {
            headers: { 'x-locale': locale },
          }),
          axios.get(`/api/campaigns/${params.id}/translations`),
        ]);

        const campaign = campaignRes.data;
        setCategories(categoriesRes.data.items);
        setFeaturedIn(Array.isArray(campaign.featuredIn) ? campaign.featuredIn : []);
        setSuggestedSeed(parseSuggestedDonations(campaign.suggestedDonations));
        setShareCountsSeed(parseSuggestedShareCounts(campaign.suggestedShareCounts));
        setShareLabelsSeed(parseShareLabels(campaign.shareLabels));

        const allTranslations = allTranslationsRes.data;

        const getTr = (locale: string) => allTranslations.find((t: any) => t.locale === locale);
        const en = getTr('en');

        const safeGoal = campaign.goalType === 'OPEN' ? 'OPEN' : 'FIXED';
        const safeMode =
          campaign.fundraisingMode === 'SHARES' ? 'SHARES' : 'AMOUNT';
        const imgs = Array.isArray(campaign.images) ? campaign.images : [];
        form.reset({
          title: campaign.title ?? '',
          slug: campaign.slug ?? '',
          seoTitle: campaign.seoTitle ?? '',
          seoDescription: campaign.seoDescription ?? '',
          seoKeyword: campaign.seoKeyword ?? '',
          ogTitle: campaign.ogTitle ?? '',
          ogDescription: campaign.ogDescription ?? '',
          ogImage: campaign.ogImage ?? '',
          seoNoIndex: campaign.seoNoIndex ?? 'false',
          faqContent: campaign.faqContent ?? '[]',
          targetAmount: Number(campaign.targetAmount) || 0,
          goalType: safeGoal,
          fundraisingMode: safeMode,
          sharePriceUSD: Number(campaign.sharePriceUSD) || 0,
          currentAmount: Number(campaign.currentAmount) || 0,
          // Many-to-many: prefer the new `categoryIds` array; fall back to the
          // legacy single `category` for campaigns whose backfill hasn't run.
          categoryIds: Array.isArray(campaign.categoryIds) && campaign.categoryIds.length > 0
            ? campaign.categoryIds
            : (campaign.category?.id ? [campaign.category.id] : []),
          isActive: Boolean(campaign.isActive),
          unlisted: Boolean(campaign.unlisted),
          // Unset on the campaign means the default, monthly.
          recommendedFrequency: isRecommendedFrequencySetting(campaign.recommendedFrequency)
            ? campaign.recommendedFrequency
            : 'monthly',
          images: imgs,
          videoUrl: campaign.videoUrl || '',
          // Legacy rows may lack EN; fall back to Arabic title so validation passes until translated.
          title_en: (en?.title && String(en.title).trim()) || (campaign.title && String(campaign.title).trim()) || '',
          ...Object.fromEntries(
            TRANSLATION_LOCALES.flatMap((l): Array<[string, string]> => {
              const t = getTr(l);
              return [
                [localeKey('title', l), (t?.title && String(t.title).trim()) || (l === 'en' ? (campaign.title && String(campaign.title).trim()) || '' : '')],
                [localeKey('image', l), t?.image || ''],
                [localeKey('videoUrl', l), t?.videoUrl || ''],
                [localeKey('slug', l), t?.slug || ''],
                [localeKey('seoTitle', l), t?.seoTitle || ''],
                [localeKey('seoDescription', l), t?.seoDescription || ''],
                [localeKey('seoKeyword', l), t?.seoKeyword || ''],
                [localeKey('ogTitle', l), t?.ogTitle || ''],
                [localeKey('ogDescription', l), t?.ogDescription || ''],
                [localeKey('ogImage', l), t?.ogImage || ''],
                [localeKey('seoNoIndex', l), t?.seoNoIndex || 'false'],
                [localeKey('faqContent', l), t?.faqContent || '[]'],
              ];
            })
          ),
        });

        setDescriptionAr(campaign.description || null);
        setDescriptions(Object.fromEntries(TRANSLATION_LOCALES.map((l) => [l, getTr(l)?.description || null])));
        setOriginalCurrentAmount(Number(campaign.currentAmount) || 0);
      } catch (error) {
        console.error('Error fetching campaign:', error);
        toast.error(dt("فشل في تحميل بيانات المشروع"));
        router.push('/dashboard/campaigns');
      } finally {
        setLoading(false);
      }
    };

    fetchData();
  }, [params.id, locale, form, router]);

  useEffect(() => {
    const onSeoDraft = (event: Event) => {
      const detail = (event as CustomEvent<Record<string, unknown>>).detail;
      const targetLocale = detail?.locale;
      if (detail?.type !== 'campaign' || (targetLocale !== 'ar' && !isTranslationLocale(String(targetLocale)))) return;
      const fields = ['seoTitle', 'seoDescription', 'seoKeyword', 'faqContent'] as const;
      for (const field of fields) {
        const value = detail[field];
        if (typeof value !== 'string') continue;
        const name = targetLocale === 'ar' ? field : localeKey(field, targetLocale as TranslationLocale);
        form.setValue(name as keyof FormValues, value as never, { shouldDirty: true, shouldValidate: true });
      }
      setActiveTab(targetLocale as FormLocale);
      toast.success(dt("تم إدراج المسودة في النموذج؛ راجعها ثم احفظ المشروع."));
    };
    window.addEventListener('seo-assistant:apply-to-form', onSeoDraft);
    return () => window.removeEventListener('seo-assistant:apply-to-form', onSeoDraft);
  }, [form]);

  useEffect(() => {
    const fetchUpdates = async () => {
      if (!params?.id) return;
      try {
        // ✅ Fetch updates with all translations
        const response = await axios.get(`/api/campaigns/${params.id}/updates/all-translations`);
        setUpdates(response.data);
      } catch (error) {
        console.error('Error fetching updates:', error);
        toast.error(dt("فشل في تحميل الإنجازات"));
      }
    };

    fetchUpdates();
  }, [params?.id]);

  const onSubmit = async (values: FormValues) => {
    if (!params?.id) return;
    if (isDescEmpty(descriptionAr)) {
      toast.error(dt("الوصف العربي مطلوب"));
      setActiveTab('ar');
      return;
    }
    if (isDescEmpty((descriptions.en ?? null))) {
      toast.error('English description is required');
      setActiveTab('en');
      return;
    }
    setSaving(true);
    try {
      // ✅ Prepare request with translations (English always sent  required)
      const willOverrideCurrentAmount =
        currentAmountUnlocked &&
        Number.isFinite(values.currentAmount) &&
        Number(values.currentAmount) !== Number(originalCurrentAmount);
      const requestData: Record<string, unknown> = {
        title: values.title,
        slug: values.slug,
        seoTitle: values.seoTitle,
        seoDescription: values.seoDescription,
        seoKeyword: values.seoKeyword,
        ogTitle: values.ogTitle,
        ogDescription: values.ogDescription,
        ogImage: values.ogImage,
        seoNoIndex: values.seoNoIndex || 'false',
        faqContent: values.faqContent || '[]',
        description: descriptionAr || '',
        goalType: values.goalType,
        fundraisingMode: values.fundraisingMode,
        targetAmount: values.goalType === 'OPEN' ? 0 : values.targetAmount,
        sharePriceUSD:
          values.fundraisingMode === 'SHARES' ? values.sharePriceUSD : null,
        categoryIds: values.categoryIds,
        isActive: values.isActive,
        unlisted: values.unlisted,
        recommendedFrequency: values.recommendedFrequency,
        images: values.images,
        videoUrl: values.videoUrl,
        ...(willOverrideCurrentAmount
          ? { currentAmount: Math.max(0, Number(values.currentAmount)) }
          : {}),
        /* English is always sent (required); every other locale whenever it
           carries anything at all  a bare cover override is worth keeping. */
        translations: Object.fromEntries(
          TRANSLATION_LOCALES.flatMap((locale) => {
            const title = String(values[localeKey('title', locale)] ?? '');
            const description = descriptions[locale] ?? null;
            const image = values[localeKey('image', locale)] ?? '';
            const videoUrl = values[localeKey('videoUrl', locale)] ?? '';
            const slug = String(values[localeKey('slug', locale)] ?? '');
            const seoTitle = String(values[localeKey('seoTitle', locale)] ?? '');
            const seoDescription = String(values[localeKey('seoDescription', locale)] ?? '');
            const seoKeyword = String(values[localeKey('seoKeyword', locale)] ?? '');
            const ogTitle = String(values[localeKey('ogTitle', locale)] ?? '');
            const ogDescription = String(values[localeKey('ogDescription', locale)] ?? '');
            const ogImage = String(values[localeKey('ogImage', locale)] ?? '');
            const seoNoIndex = String(values[localeKey('seoNoIndex', locale)] ?? 'false');
            const faqContent = String(values[localeKey('faqContent', locale)] ?? '[]');
            if (locale !== 'en' && !title && isDescEmpty(description) && !image && !videoUrl && !slug && !seoTitle && !seoDescription && !seoKeyword && !ogTitle && !ogDescription && !ogImage && seoNoIndex !== 'true' && faqContent === '[]') return [];
            return [[locale, { title, description: description ?? EMPTY_TIPTAP_DOC_JSON, image, videoUrl, slug, seoTitle, seoDescription, seoKeyword, ogTitle, ogDescription, ogImage, seoNoIndex, faqContent }]];
          })
        ),
        suggestedDonations:
          values.fundraisingMode === 'AMOUNT'
            ? suggestedDonationsRef.current?.getPayload()
            : null,
        suggestedShareCounts:
          values.fundraisingMode === 'SHARES'
            ? suggestedShareCountsRef.current?.getPayload()
            : null,
        shareLabels:
          values.fundraisingMode === 'SHARES'
            ? shareLabelsRef.current?.getPayload() ?? null
            : null,
      };

      await axios.put(`/api/campaigns/${params.id}`, requestData);
      toast.success(dt("تم تحديث المشروع بنجاح"));
      // What is on screen is now what is saved: no "unsaved changes" warning for it.
      form.reset(values);
      if (willOverrideCurrentAmount) {
        setOriginalCurrentAmount(Math.max(0, Number(values.currentAmount)));
        setCurrentAmountUnlocked(false);
      }
      //router.push('/dashboard/campaigns');
    } catch (error) {
      console.error('Error updating campaign:', error);
      toast.error(errorMessage(error, dt("فشل في تحديث المشروع")));
    } finally {
      setSaving(false);
    }
  };

  const onCampaignFormInvalid = (errors: FieldErrors<FormValues>) => {
    const first = Object.keys(errors)[0];
    if (first) setActiveTab(tabForCampaignInvalidField(first));
    toast.error(firstCampaignFormErrorMessage(errors));
  };

  // Per-locale single-image upload (optional override  fallback is the main Arabic cover).
  const [uploadingLocale, setUploadingLocale] = useState<null | TranslationLocale>(null);

  type LocaleImageKey = `image_${TranslationLocale}`;
  type LocaleVideoKey = `videoUrl_${TranslationLocale}`;

  const handleLocaleImageUpload = async (
    locale: TranslationLocale,
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = '';
    if (!file) return;
    const rejection = validateImageFile(file);
    if (rejection) {
      toast.error(rejection);
      return;
    }
    setUploadingLocale(locale);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const response = await axios.post('/api/upload', formData);
      form.setValue(`image_${locale}` as LocaleImageKey, response.data?.url ?? '', {
        shouldDirty: true,
      });
      toast.success(dt("تم رفع الصورة"));
    } catch (err) {
      console.error('Locale image upload error:', err);
      toast.error(errorMessage(err, dt("فشل رفع الصورة")));
    } finally {
      setUploadingLocale(null);
    }
  };

  const removeLocaleImage = (locale: TranslationLocale) => {
    const key = `image_${locale}` as LocaleImageKey;
    const current = form.getValues(key);
    if (current) {
      const publicId = current.split('/').slice(-1)[0]?.split('.')[0];
      if (publicId) axios.delete(`/api/upload?publicId=${publicId}`).catch(() => {});
    }
    form.setValue(key, '', { shouldDirty: true });
  };

  const renderLocaleMedia = (locale: TranslationLocale) => {
    const name = localeNativeLabel(locale);
    const labels = {
      image: dt("صورة الغلاف ({0})  اختيارية", [name]),
      imageHint: dt("رفع غلاف {0}", [name]),
      video: dt("رابط الفيديو ({0})  اختياري", [name]),
      videoHint: dt("رابط فيديو خاص بهذه اللغة."),
      optionalNote: dt("الصورة ورابط الفيديو هنا اختياريان  يحلّان محل الغلاف/الفيديو العربي فقط عند تعبئتهما. الصورة الرئيسية العربية (≥ 1) هي المطلوبة وحدها."),
    };
    const direction = 'rtl' as const;
    const imageKey = `image_${locale}` as LocaleImageKey;
    const videoKey = `videoUrl_${locale}` as LocaleVideoKey;
    const isUploading = uploadingLocale === locale;
    return (
      <div className="space-y-4 mt-2" dir={direction}>
        <div className="flex items-start gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          <AlertCircle className="h-3.5 w-3.5 mt-0.5 shrink-0" />
          <span>{labels.optionalNote}</span>
        </div>

        <FormField
          control={form.control}
          name={imageKey}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{labels.image}</FormLabel>
              <FormControl>
                <div>
                  {field.value ? (
                    <div className="relative group w-56">
                      <img
                        src={field.value}
                        alt="locale cover"
                        className="w-56 h-40 object-cover rounded-lg border border-gray-200"
                      />
                      <button
                        type="button"
                        onClick={() => removeLocaleImage(locale)}
                        className="absolute top-2 right-2 p-1 bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => handleLocaleImageUpload(locale, e)}
                        className="hidden"
                        id={`edit-locale-image-${locale}`}
                        disabled={isUploading}
                      />
                      <label
                        htmlFor={`edit-locale-image-${locale}`}
                        className={`flex flex-col items-center justify-center w-56 h-32 border-2 border-dashed border-gray-300 rounded-lg cursor-pointer hover:border-brand transition-colors ${
                          isUploading ? 'opacity-50 cursor-not-allowed' : ''
                        }`}
                      >
                        {isUploading ? (
                          <Loader2 className="w-6 h-6 animate-spin text-brand" />
                        ) : (
                          <>
                            <Upload className="w-6 h-6 text-gray-400" />
                            <span className="mt-2 text-xs text-gray-500">{labels.imageHint}</span>
                          </>
                        )}
                      </label>
                    </>
                  )}
                </div>
              </FormControl>
              <FormDescription className="text-xs">
                {labels.imageHint}  1200×675 (16:9), JPG/PNG, ≤ 2MB.
              </FormDescription>
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name={videoKey}
          render={({ field }) => (
            <FormItem>
              <FormLabel>{labels.video}</FormLabel>
              <FormControl>
                <Input {...field} dir="ltr" placeholder="https://www.youtube.com/watch?v=..." />
              </FormControl>
              <FormDescription className="text-xs">{labels.videoHint}</FormDescription>
            </FormItem>
          )}
        />
      </div>
    );
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;

    const currentImages = form.getValues('images');
    if (currentImages.length + files.length > 20) {
      toast.error(dt("الحد الأقصى 20 صورة"));
      return;
    }

    setUploadingImage(true);
    const uploadPromises = Array.from(files).map(async (file) => {
      const formData = new FormData();
      formData.append('file', file);

      try {
        const response = await axios.post('/api/upload', formData);
        return response.data.url;
      } catch (error) {
        console.error('Error uploading image:', error);
        throw error;
      }
    });

    try {
      const uploadedUrls = await Promise.all(uploadPromises);
      form.setValue('images', [...currentImages, ...uploadedUrls]);
      toast.success(dt("تم رفع الصور بنجاح"));
    } catch {
      toast.error(dt("فشل في رفع الصور"));
    } finally {
      setUploadingImage(false);
    }
  };

  const removeImage = async (index: number) => {
    try {
      const currentImages = form.getValues('images');
      const imageUrl = currentImages[index];

      const publicId = imageUrl.split('/').slice(-1)[0].split('.')[0];
      if (publicId) {
        await axios.delete(`/api/upload?publicId=${publicId}`);
      }

      const newImages = currentImages.filter((_, i) => i !== index);
      form.setValue('images', newImages);
      toast.success(dt("تم حذف الصورة بنجاح"));
    } catch (error) {
      console.error('Error removing image:', error);
      toast.error(dt("فشل في حذف الصورة"));
    }
  };

  const reorderImages = (from: number, to: number) => {
    if (from === to) return;
    const list = [...form.getValues('images')];
    if (from < 0 || from >= list.length || to < 0 || to >= list.length) return;
    const [moved] = list.splice(from, 1);
    list.splice(to, 0, moved);
    form.setValue('images', list, { shouldValidate: true, shouldDirty: true });
    if (to === 0 && from !== 0) {
      toast.success(dt("تم تعيين الصورة الرئيسية"));
    }
  };

  const handleAddUpdate = async (data: UpdateFormValues) => {
    try {
      setUpdateLoading(true);

      // ✅ Prepare update with translations
      const requestData = {
        title: data.title,
        description: data.description,
        image: updateImage,
        videoUrl: data.videoUrl,
        translations: Object.fromEntries(
          TRANSLATION_LOCALES.map((l) => [l, { title: data[localeKey('title', l)] ?? '', description: data[localeKey('description', l)] ?? '' }])
        ),
      };

      const response = await axios.post(
        `/api/campaigns/${params.id}/updates`,
        requestData
      );

      setUpdates(prev => [response.data, ...prev]);
      updateForm.reset();
      setUpdateImage('');
      setIsUpdateDialogOpen(false);
      setUpdateActiveTab('ar');
      if (sendUpdateAsCampaign && response.data?.id) {
        setSendUpdateAsCampaign(false);
        router.push(`/dashboard/communication/campaigns/new?updateId=${response.data.id}`);
      }
      toast.success(dt("تم إضافة التحديث بنجاح"));
    } catch (error) {
      console.error('Error adding update:', error);
      toast.error(errorMessage(error, dt("فشل في إضافة التحديث")));
    } finally {
      setUpdateLoading(false);
    }
  };

  const handleEditUpdate = async (id: string, data: UpdateFormValues) => {
    setUpdateLoading(true);
    try {
      // ✅ Prepare update with translations
      const requestData = {
        title: data.title,
        description: data.description,
        /* The dialog starts from the saved photo, so an empty value is a removal. */
        image: updateImage || null,
        videoUrl: data.videoUrl,
        translations: Object.fromEntries(
          TRANSLATION_LOCALES.map((l) => [l, { title: data[localeKey('title', l)] ?? '', description: data[localeKey('description', l)] ?? '' }])
        ),
      };

      const response = await axios.patch(
        `/api/campaigns/${params.id}/updates/${id}`,
        requestData
      );

      setUpdates(updates.map(update => update.id === id ? response.data : update));
      setIsEditUpdateDialogOpen(false);
      setSelectedUpdate(null);
      setUpdateImage('');
      setUpdateActiveTab('ar');
      toast.success(dt("تم تحديث التحديث بنجاح"));
    } catch (error) {
      console.error('Error editing update:', error);
      toast.error(errorMessage(error, dt("فشل في تحديث التحديث")));
    } finally {
      setUpdateLoading(false);
    }
  };

  const handleDeleteUpdate = async (id: string) => {
    if (!window.confirm(dt("هل أنت متأكد من حذف هذا التحديث؟"))) return;

    try {
      await axios.delete(`/api/campaigns/${params.id}/updates/${id}`);
      setUpdates(updates.filter(update => update.id !== id));
      toast.success(dt("تم حذف التحديث بنجاح"));
    } catch (error) {
      console.error('Error deleting update:', error);
      toast.error(errorMessage(error, dt("فشل في حذف التحديث")));
    }
  };

  const openEditDialog = (update: Update) => {
    setSelectedUpdate(update);

    const getUT = (locale: string) => update.translations?.find(t => t.locale === locale);

    updateForm.reset({
      title: update.title,
      description: update.description,
      videoUrl: update.videoUrl || '',
      ...Object.fromEntries(
        TRANSLATION_LOCALES.flatMap((l) => [
          [localeKey('title', l), getUT(l)?.title || ''],
          [localeKey('description', l), getUT(l)?.description || ''],
        ])
      ),
    });

    setUpdateImage(update.image || '');
    setIsEditUpdateDialogOpen(true);
  };

  // ✅ Check translation completeness
  const getTranslationStatus = () => {
    const done: Record<string, boolean> = {};
    for (const locale of TRANSLATION_LOCALES) {
      done[locale] = !!form.getValues(localeKey('title', locale)) && !isDescEmpty(descriptions[locale] ?? null);
    }
    const completed = Object.values(done).filter(Boolean).length;
    return { completed, total: TRANSLATION_LOCALES.length, done, hasEn: !!done.en };
  };

  /* Machine translations land in the form (titles) and the description map;
     only empty targets are filled unless the editor asked to replace. */
  const applyTranslations = (translations: TranslatedLocales, overwrite: boolean) => {
    let touchedEditors = false;
    for (const [code, t] of Object.entries(translations)) {
      if (!isTranslationLocale(code)) continue;
      const locale: TranslationLocale = code;
      const key = localeKey('title', locale);
      if (t.fields.title && (overwrite || !String(form.getValues(key) ?? '').trim())) {
        form.setValue(key, t.fields.title, { shouldDirty: true });
      }
      if (t.richFields.description && (overwrite || isDescEmpty(descriptionsRef.current[locale] ?? null))) {
        descriptionsRef.current = { ...descriptionsRef.current, [locale]: t.richFields.description };
        touchedEditors = true;
      }
    }
    if (touchedEditors) {
      setDescriptions(descriptionsRef.current);
      setEditorVersion((v) => v + 1);
    }
  };

  /* Same for the update dialog, whose fields are all plain strings on its form. */
  const applyUpdateTranslations = (translations: TranslatedLocales, overwrite: boolean) => {
    for (const [code, t] of Object.entries(translations)) {
      if (!isTranslationLocale(code)) continue;
      const locale: TranslationLocale = code;
      for (const field of UPDATE_LOCALE_FIELDS) {
        const value = t.fields[field];
        const key = localeKey(field, locale);
        if (value && (overwrite || !String(updateForm.getValues(key) ?? '').trim())) {
          updateForm.setValue(key, value, { shouldDirty: true });
        }
      }
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <Loader2 className="w-8 h-8 animate-spin text-brand" />
      </div>
    );
  }

  const translationStatus = getTranslationStatus();

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight">{dt("تعديل المشروع")}</h1>
          <p className="text-gray-600">{dt("قم بتحديث معلومات المشروع")}</p>

          {/* ✅ Translation Status Badge */}
          <div className="flex items-center gap-2 mt-2">
            <Globe className="w-4 h-4 text-gray-500" />
            <span className="text-sm text-gray-600">
              {dtx("الترجمات: {0}/{1}", [translationStatus.completed, translationStatus.total])}
            </span>
            {TRANSLATION_LOCALES.filter((l) => translationStatus.done[l]).map((l) => (
              <span key={l} title={`${localeNativeLabel(l)} available`}><CheckCircle2 className="w-4 h-4 text-green-600" /></span>
            ))}
          </div>
        </div>
        <Button
          type="button"
          variant="outline"
          onClick={() => router.push('/dashboard/campaigns')}
          className="gap-2"
        >
          <ArrowLeft className="w-4 h-4" />
          {dt("العودة")}</Button>
      </div>

      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit, onCampaignFormInvalid)} className="space-y-6">
          {/* ✅ Multi-Language Tabs for Campaign Info */}
          <Card className="p-6">
            <div className="flex items-center gap-2 mb-4">
              <Languages className="w-5 h-5 text-gray-700" />
              <h2 className="text-lg font-semibold">{dt("المعلومات الأساسية")}</h2>
            </div>

            <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as any)}>
              <CampaignLocaleTabTriggers
                done={translationStatus.done}
                leadingTrigger={<LocaleTabTrigger locale="ar" required />}
              />

              {/* Arabic Tab */}
              <TabsContent value="ar" className="space-y-6">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  <FormField
                    control={form.control}
                    name="categoryIds"
                    render={({ field }) => {
                      const selected = field.value ?? [];
                      const selectedCategories = categories.filter((c) =>
                        selected.includes(c.id)
                      );
                      const toggle = (id: string) => {
                        const next = selected.includes(id)
                          ? selected.filter((x) => x !== id)
                          : [...selected, id];
                        field.onChange(next);
                      };
                      return (
                        <FormItem dir={dashDir()}>
                          <FormLabel>{dt("الحملات *")}</FormLabel>
                          <Popover>
                            <PopoverTrigger asChild>
                              <FormControl>
                                <Button
                                  type="button"
                                  variant="outline"
                                  role="combobox"
                                  className="w-full justify-between font-normal"
                                >
                                  {selectedCategories.length > 0
                                    ? dt("{0} حملة مختارة", [selectedCategories.length])
                                    : dt("اختر حملة أو أكثر")}
                                  <ChevronsUpDown className="me-2 h-4 w-4 shrink-0 opacity-50" />
                                </Button>
                              </FormControl>
                            </PopoverTrigger>
                            <PopoverContent
                              className="w-full p-0"
                              align="start"
                              style={{ width: 'var(--radix-popover-trigger-width)' }}
                            >
                              <Command>
                                <CommandInput placeholder={dt("ابحث عن حملة...")} />
                                <CommandList>
                                  <CommandEmpty>{dt("لا توجد نتائج")}</CommandEmpty>
                                  <CommandGroup>
                                    {categories.map((category) => {
                                      const isSel = selected.includes(category.id);
                                      return (
                                        <CommandItem
                                          key={category.id}
                                          value={category.name}
                                          onSelect={() => toggle(category.id)}
                                        >
                                          <Check
                                            className={`ms-2 h-4 w-4 ${
                                              isSel ? 'opacity-100' : 'opacity-0'
                                            }`}
                                          />
                                          {category.name}
                                        </CommandItem>
                                      );
                                    })}
                                  </CommandGroup>
                                </CommandList>
                              </Command>
                            </PopoverContent>
                          </Popover>
                          {selectedCategories.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mt-2">
                              {selectedCategories.map((c) => (
                                <Badge
                                  key={c.id}
                                  variant="secondary"
                                  className="gap-1.5 ps-1"
                                >
                                  <span>{c.name}</span>
                                  <button
                                    type="button"
                                    onClick={() => toggle(c.id)}
                                    className="rounded-full hover:bg-black/10 p-0.5"
                                    aria-label={dt("إزالة {0}", [c.name])}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                </Badge>
                              ))}
                            </div>
                          )}
                          <FormDescription className="text-xs">
                            {dt("يمكن للمشروع أن ينتمي لأكثر من حملة  سيظهر في صفحة كل حملة مختارة.")}</FormDescription>
                          <FormMessage />
                        </FormItem>
                      );
                    }}
                  />

                  <FormField
                    control={form.control}
                    name="title"
                    render={({ field }) => (
                      <FormItem dir={dashDir()}>
                        <FormLabel>{dt("عنوان المشروع *")}</FormLabel>
                        <FormControl>
                          <Input {...field} placeholder={dt("أدخل عنوان المشروع")} />
                        </FormControl>
                        <FormMessage />
                      </FormItem>
                    )}
                  />

                </div>

                {featuredIn.length > 0 ? (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm" dir={dashDir()}>
                    <p className="font-semibold text-amber-900">{dt("هذا المشروع ظاهر داخل {0} مشروعًا كبيرًا:", [featuredIn.length])}</p>
                    <ul className="mt-1.5 flex flex-wrap gap-2">
                      {featuredIn.map((row) => (
                        <li key={row.id}>
                          <Link
                            href={`/dashboard/content/super-categories/${row.id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 underline decoration-dotted hover:bg-amber-100"
                          >
                            {row.title}
                            {!row.isActive ? <span className="text-slate-400">({dt("غير منشور")})</span> : null}
                          </Link>
                        </li>
                      ))}
                    </ul>
                    <p className="mt-1.5 text-xs text-amber-800">{dt("تعطيل أو أرشفة المشروع لا يزيله من هذه المشاريع الكبرى تلقائيًا؛ راجعها بعد الحفظ.")}</p>
                  </div>
                ) : null}

                <FormItem dir={dashDir()}>
                  <FormLabel>{dt("وصف المشروع *")}</FormLabel>
                  <WysiwygEditor
                    defaultValue={parseEditorContent(descriptionAr)}
                    onUpdate={(editor) => setDescriptionAr(JSON.stringify(editor?.getJSON()))}
                    className={editorClassName}
                  />
                </FormItem>
                <CampaignTranslateBar
                  arabic={{ title: form.watch('title') ?? '', description: descriptionAr }}
                  onTranslated={applyTranslations}
                />
                <CampaignArabicSeoFields form={form} />
              </TabsContent>

              <CampaignLocaleTabContents
                form={form}
                descriptions={descriptions}
                onDescription={setDescription}
                editorVersion={editorVersion}
                parseEditorContent={parseEditorContent}
                editorClassName={editorClassName}
                renderMedia={renderLocaleMedia}
                arabic={{ title: form.watch('title') ?? '', description: descriptionAr }}
                onTranslated={applyTranslations}
              />
            </Tabs>
          </Card>

          {/* Campaign Settings */}
          <Card className="p-6">
            <h2 className="text-lg font-semibold mb-4">{dt("إعدادات المشروع")}</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <FormField
                control={form.control}
                name="goalType"
                render={({ field }) => (
                  <FormItem dir={dashDir()}>
                    <FormLabel>{dt("نوع الهدف")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={dt("اختر نوع الهدف")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="FIXED">{dt("هدف محدد (شريط تقدم)")}</SelectItem>
                        <SelectItem value="OPEN">{dt("هدف مفتوح (بدون هدف نهائي)")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {dt("الهدف المفتوح يخفي المبلغ المستهدف وشريط النسبة؛ يبقى إجمالي ما جُمع ظاهرًا.")}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="fundraisingMode"
                render={({ field }) => (
                  <FormItem dir={dashDir()}>
                    <FormLabel>{dt("طريقة التبرع")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={dt("طريقة التبرع")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="AMOUNT">{dt("مبلغ حر")}</SelectItem>
                        <SelectItem value="SHARES">{dt("سهوم (سعر السهم × العدد)")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {dt("في وضع السهوم يحدد المتبرع عدد الأسهم؛ المبلغ = العدد × سعر السهم (بالدولار).")}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name="recommendedFrequency"
                render={({ field }) => (
                  <FormItem dir={dashDir()}>
                    <FormLabel>{dt("طريقة التبرع الموصى بها")}</FormLabel>
                    <Select onValueChange={field.onChange} value={field.value}>
                      <FormControl>
                        <SelectTrigger>
                          <SelectValue placeholder={dt("طريقة التبرع الموصى بها")} />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent>
                        <SelectItem value="monthly">{dt("شهريًا (الافتراضي)")}</SelectItem>
                        <SelectItem value="friday">{dt("تبرع كل جمعة")}</SelectItem>
                        <SelectItem value="daily">{dt("يوميًا")}</SelectItem>
                        <SelectItem value="once">{dt("مرة واحدة")}</SelectItem>
                        <SelectItem value="none">{dt("بدون توصية")}</SelectItem>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {dt("الخيار الذي يظهر عليه وسم «نوصي به» عندما يختار المتبرع طريقة تبرعه من بطاقة المشروع (لا يُحدَّد أي خيار مسبقًا؛ المتبرع يختار بنفسه). «بدون توصية» لا يميّز أي خيار.")}</FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {form.watch('goalType') === 'FIXED' && (
                <FormField
                  control={form.control}
                  name="targetAmount"
                  render={({ field }) => (
                    <FormItem dir={dashDir()}>
                      <FormLabel>{dt("المبلغ المستهدف ($) *")}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          {...field}
                          onChange={(e) =>
                            field.onChange(parseFloat(e.target.value) || 0)
                          }
                          placeholder={dt("أدخل المبلغ المستهدف ($)")}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {form.watch('fundraisingMode') === 'SHARES' && (
                <FormField
                  control={form.control}
                  name="sharePriceUSD"
                  render={({ field }) => (
                    <FormItem dir={dashDir()}>
                      <FormLabel>{dt("سعر السهم الواحد (USD) *")}</FormLabel>
                      <FormControl>
                        <Input
                          type="number"
                          step="0.01"
                          {...field}
                          value={field.value ?? ''}
                          onChange={(e) =>
                            field.onChange(parseFloat(e.target.value) || 0)
                          }
                          placeholder={dt("مثال: 100")}
                        />
                      </FormControl>
                      <FormDescription>
                        {dt("سعر كل سهم بالدولار؛ يُحوَّل تلقائيًا لعملة العرض للمتبرع.")}</FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name="currentAmount"
                render={({ field }) => (
                  <FormItem dir={dashDir()}>
                    <div className="flex items-center justify-between gap-2">
                      <FormLabel>{dt("المبلغ الحالي")}</FormLabel>
                      {!currentAmountUnlocked ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="h-7 px-3 text-xs border-amber-500 text-amber-700 hover:bg-amber-50"
                          onClick={() => {
                            setUnlockConfirmText('');
                            setUnlockDialogOpen(true);
                          }}
                        >
                          <AlertCircle className="w-3.5 h-3.5 me-1" />
                          {dt("فتح للتعديل")}</Button>
                      ) : (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="h-7 px-3 text-xs text-gray-500 hover:text-gray-700"
                          onClick={() => {
                            form.setValue('currentAmount', originalCurrentAmount);
                            setCurrentAmountUnlocked(false);
                          }}
                        >
                          {dt("إلغاء التعديل")}</Button>
                      )}
                    </div>
                    <FormControl>
                      <Input
                        type="number"
                        {...field}
                        onChange={(e) => field.onChange(parseFloat(e.target.value) || 0)}
                        placeholder={dt("المبلغ الحالي")}
                        disabled={!currentAmountUnlocked}
                        className={
                          currentAmountUnlocked
                            ? 'border-red-500 ring-1 ring-red-200 focus-visible:ring-red-300'
                            : ''
                        }
                      />
                    </FormControl>
                    {currentAmountUnlocked ? (
                      <Alert
                        variant="destructive"
                        className="mt-2 border-red-300 bg-red-50 text-red-800"
                      >
                        <AlertCircle className="h-4 w-4" />
                        <AlertDescription className="text-xs leading-relaxed">
                          {dt("أنت الآن تعدّل ")}<strong>{dt("المبلغ الحالي")}</strong> {dt(" يدوياً. هذه قيمة حساسة تُحدَّث تلقائياً مع التبرعات؛ تجاوزها يدوياً قد يخلق فرقاً مع سجل التبرعات ويظهر للمتبرعين على صفحة المشروع. سيُطبَّق التغيير عند حفظ النموذج.")}{Number(field.value) !== Number(originalCurrentAmount) && (
                            <span className="block mt-1 font-mono">
                              {originalCurrentAmount.toLocaleString()} -{' '}
                              {Number(field.value || 0).toLocaleString()}
                            </span>
                          )}
                        </AlertDescription>
                      </Alert>
                    ) : (
                      <FormDescription>
                        {dt("يُحدَّث المبلغ الحالي تلقائياً مع التبرعات. يمكن للمسؤول تجاوزه يدوياً بعد تأكيد صريح.")}</FormDescription>
                    )}
                  </FormItem>
                )}
              />

              <Dialog
                open={unlockDialogOpen}
                onOpenChange={(open) => {
                  setUnlockDialogOpen(open);
                  if (!open) setUnlockConfirmText('');
                }}
              >
                <DialogContent className="font-sans" dir={dashDir()}>
                  <DialogHeader>
                    <DialogTitle className="text-red-700 flex items-center gap-2">
                      <AlertCircle className="w-5 h-5" />
                      {dt("تأكيد تعديل المبلغ الحالي")}</DialogTitle>
                  </DialogHeader>
                  <div className="space-y-3 text-sm leading-relaxed text-gray-700">
                    <p>
                      {dt("أنت على وشك تعديل ")}<strong>{dt("المبلغ الحالي")}</strong> {dt(" لهذا المشروع يدوياً. هذا الحقل يُحسب تلقائياً من سجل التبرعات الفعلية.")}</p>
                    <ul className="list-disc ps-5 space-y-1 text-xs text-gray-600">
                      <li>{dt("القيمة الجديدة ستظهر للمتبرعين فوراً على صفحة المشروع.")}</li>
                      <li>{dt("قد يظهر فرق بين هذا المبلغ ومجموع التبرعات في التقارير.")}</li>
                      <li>{dt("يُسجَّل هذا الإجراء في سجل التدقيق (audit log).")}</li>
                      <li>{dt("المبلغ الحالي قبل التعديل: ")}<strong>{originalCurrentAmount.toLocaleString()}</strong></li>
                    </ul>
                    <div className="space-y-1.5 pt-2">
                      <label className="text-sm font-medium text-gray-800">
                        {dt("اكتب الجملة التالية للمتابعة: ")}
                        <span className="font-mono text-red-700">
                          {CURRENT_AMOUNT_UNLOCK_PHRASE}
                        </span>
                      </label>
                      <Input
                        autoFocus
                        value={unlockConfirmText}
                        onChange={(e) => setUnlockConfirmText(e.target.value)}
                        placeholder={CURRENT_AMOUNT_UNLOCK_PHRASE}
                        className="font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-2">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => {
                        setUnlockDialogOpen(false);
                        setUnlockConfirmText('');
                      }}
                    >
                      {dt("إلغاء")}</Button>
                    <Button
                      type="button"
                      disabled={
                        unlockConfirmText.trim() !== CURRENT_AMOUNT_UNLOCK_PHRASE
                      }
                      className="!bg-red-600 hover:!bg-red-700 !text-white disabled:!bg-red-300"
                      onClick={() => {
                        setCurrentAmountUnlocked(true);
                        setUnlockDialogOpen(false);
                        setUnlockConfirmText('');
                      }}
                    >
                      {dt("تأكيد وفتح الحقل")}</Button>
                  </div>
                </DialogContent>
              </Dialog>

              <FormField
                control={form.control}
                name="videoUrl"
                render={({ field }) => (
                  <FormItem className="md:col-span-2">
                    <FormLabel>{dt("رابط الفيديو (اختياري)")}</FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        placeholder={dt("أدخل رابط الفيديو (YouTube أو Facebook)")}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </div>
            {!loading &&
              shareCountsSeed !== undefined &&
              form.watch('fundraisingMode') === 'SHARES' && (
                <div className="mt-6 space-y-4">
                  <SuggestedShareCountsSection
                    ref={suggestedShareCountsRef}
                    key={`${params?.id}-shares`}
                    initialConfig={shareCountsSeed}
                  />
                  <ShareLabelsSection
                    ref={shareLabelsRef}
                    key={`${params?.id}-share-labels`}
                    initialConfig={shareLabelsSeed ?? null}
                  />
                </div>
              )}
            {!loading &&
              suggestedSeed !== undefined &&
              form.watch('fundraisingMode') === 'AMOUNT' && (
                <div className="mt-6">
                  <SuggestedDonationsSection
                    ref={suggestedDonationsRef}
                    key={`${params?.id}-amount`}
                    initialConfig={suggestedSeed}
                  />
                </div>
              )}
          </Card>

          {/* Images */}
          <Card className="p-6">
            <FormField
              control={form.control}
              name="images"
              render={({ field }) => (
                <FormItem dir={dashDir()}>
                  <FormLabel>{dt("صور المشروع")}</FormLabel>
                  <FormControl>
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
                        {field.value.map((url, index) => {
                          const isMain = index === 0;
                          const isDragging = draggedImageIndex === index;
                          const isDropTarget = dragOverImageIndex === index && draggedImageIndex !== index;
                          return (
                            <div
                              key={url}
                              draggable
                              onDragStart={(e) => {
                                setDraggedImageIndex(index);
                                e.dataTransfer.effectAllowed = 'move';
                              }}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverImageIndex !== index) setDragOverImageIndex(index);
                              }}
                              onDragLeave={() => {
                                if (dragOverImageIndex === index) setDragOverImageIndex(null);
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                if (draggedImageIndex !== null && draggedImageIndex !== index) {
                                  reorderImages(draggedImageIndex, index);
                                }
                                setDraggedImageIndex(null);
                                setDragOverImageIndex(null);
                              }}
                              onDragEnd={() => {
                                setDraggedImageIndex(null);
                                setDragOverImageIndex(null);
                              }}
                              className={`relative group rounded-lg cursor-move transition-all ${
                                isMain
                                  ? 'ring-4 ring-brand ring-offset-2 shadow-lg'
                                  : 'ring-1 ring-gray-200 hover:ring-brand/40'
                              } ${isDragging ? 'opacity-40 scale-95' : ''} ${
                                isDropTarget ? 'ring-4 ring-brand-orange ring-offset-2' : ''
                              }`}
                            >
                              <img
                                src={url}
                                alt={dt("صورة {0}", [index + 1])}
                                draggable={false}
                                className="w-full h-32 object-cover rounded-lg pointer-events-none select-none"
                              />
                              {isMain && (
                                <div className="absolute top-0 inset-x-0 bg-gradient-to-b from-brand to-brand/0 rounded-t-lg p-2 flex items-center gap-1.5">
                                  <Star className="w-4 h-4 text-white fill-white" />
                                  <span className="text-white text-xs font-bold drop-shadow">{dt("الصورة الرئيسية")}</span>
                                </div>
                              )}
                              <div className="absolute top-2 end-2 p-1 bg-black/50 text-white rounded opacity-0 group-hover:opacity-100 transition-opacity">
                                <GripVertical className="w-4 h-4" />
                              </div>
                              <button
                                type="button"
                                onClick={() => removeImage(index)}
                                className="absolute top-2 start-2 p-1 bg-red-500 text-white rounded-full opacity-0 group-hover:opacity-100 transition-opacity"
                              >
                                <X className="w-4 h-4" />
                              </button>
                              {!isMain && (
                                <button
                                  type="button"
                                  onClick={() => reorderImages(index, 0)}
                                  title={dt("تعيين كصورة رئيسية")}
                                  className="absolute bottom-2 end-2 px-2 py-1 bg-white text-brand text-xs font-semibold rounded shadow opacity-0 group-hover:opacity-100 transition-opacity flex items-center gap-1 hover:bg-brand hover:text-white"
                                >
                                  <Star className="w-3 h-3" />
                                  {dt("جعلها الرئيسية")}</button>
                              )}
                              <div className="absolute bottom-2 start-2 px-1.5 py-0.5 bg-black/60 text-white text-[10px] rounded font-mono">
                                {index + 1}
                              </div>
                            </div>
                          );
                        })}
                        {field.value.length < 20 && (
                          <div className="relative">
                            <input
                              type="file"
                              accept="image/*"
                              multiple
                              onChange={handleImageUpload}
                              className="hidden"
                              id="images"
                              disabled={uploadingImage}
                            />
                            <label
                              htmlFor="images"
                              className="flex flex-col items-center justify-center w-full h-32 border-2 border-dashed border-gray-300 rounded-lg cursor-pointer hover:border-brand transition-colors"
                            >
                              {uploadingImage ? (
                                <Loader2 className="w-6 h-6 animate-spin text-brand" />
                              ) : (
                                <>
                                  <Upload className="w-6 h-6 text-gray-400" />
                                  <span className="mt-2 text-sm text-gray-500">
                                    {dt("اضغط لإضافة صور")}</span>
                                </>
                              )}
                            </label>
                          </div>
                        )}
                      </div>
                      <FormDescription>
                        {dt("يمكنك رفع حتى 20 صورة للمشروع. ")}<strong>{dt("الصورة الأولى")}</strong> {dt(" ستكون الصورة الرئيسية المعروضة.")}<br />
                        {dt("اسحب الصور لإعادة ترتيبها، أو اضغط زر ")}<strong>{dt("«جعلها الرئيسية»")}</strong> {dt(" لتغيير الصورة الرئيسية.")}<br />
                        <span className="text-amber-700">
                          {dt("الحجم المُوصى به: ")}<strong>1200×900 px</strong> {dt(" (نسبة 4:3)، صيغة JPG أو PNG، حجم الملف لا يزيد عن 2MB.")}</span>
                      </FormDescription>
                    </div>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </Card>

          {/* Status */}
          <Card className="p-6">
            <FormField
              control={form.control}
              name="isActive"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between">
                  <div>
                    <FormLabel>{dt("حالة المشروع")}</FormLabel>
                    <FormDescription>
                      {dt("تحديد ما إذا كانت المشروع نشطة أم لا")}</FormDescription>
                  </div>
                  <FormControl>
                    <Switch
                      checked={field.value}
                      onCheckedChange={field.onChange}
                    />
                  </FormControl>
                </FormItem>
              )}
            />
          </Card>

          {/* Not the same as unpublishing: it still takes donations, it is
              only kept out of the catalogue  for the projects the team writes
              for the Ramadan pages. */}
          <Card className="p-6">
            <FormField
              control={form.control}
              name="unlisted"
              render={({ field }) => (
                <FormItem className="flex items-center justify-between">
                  <div>
                    <FormLabel>{dt("إخفاء من قائمة المشاريع")}</FormLabel>
                    <FormDescription>
                      {dt("المشروع يستقبل التبرعات كالمعتاد، لكنه لا يظهر في صفحة المشاريع ولا في التصنيفات. للمشاريع التي تُكتب لصفحات رمضان وحدها.")}</FormDescription>
                  </div>
                  <FormControl>
                    <Switch checked={field.value} onCheckedChange={field.onChange} />
                  </FormControl>
                </FormItem>
              )}
            />
          </Card>

          {!form.getValues('isActive') && (
            <Alert variant="destructive">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className='mt-[5px]'>
                {dt("تحذير: المشروع غير نشطة حالياً. لن يتمكن المستخدمون من رؤيتها أو التبرع لها.")}</AlertDescription>
            </Alert>
          )}

          {/* SEO الذكي card mounts here via DashboardAutoEnhancements portal. */}
          <div id="dashboard-project-seo-anchor" />

          {/* Project updates  the posts donors see in the project page's Updates feed. */}
          <Card className="overflow-hidden p-0">
            <div className="flex flex-col gap-4 border-b border-slate-100 bg-slate-50/60 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-brand/10 text-brand">
                  <Newspaper className="h-5 w-5" />
                </span>
                <div className="space-y-0.5">
                  <h2 className="flex items-center gap-2 text-lg font-semibold text-slate-900">
                    {dt("إنجازات المشروع")}<span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs font-semibold text-slate-600">{updates.length}</span>
                  </h2>
                  <p className="text-sm text-slate-500">{dt("منشورات من الميدان تظهر للمتبرعين في صفحة المشروع، ويمكن إرسال أيٍّ منها بالبريد لمتبرعي المشروع.")}</p>
                </div>
              </div>
              <Dialog open={isUpdateDialogOpen} onOpenChange={setIsUpdateDialogOpen}>
                <DialogTrigger asChild>
                  <Button type="button" className="shrink-0 gap-2">
                    <Plus className="w-4 h-4" />
                    {dt("إضافة تحديث")}</Button>
                </DialogTrigger>
                <DialogContent className="sm:max-w-[700px] max-h-[90vh] overflow-y-auto">
                  <DialogHeader>
                    <DialogTitle>{dt("إضافة تحديث جديد")}</DialogTitle>
                  </DialogHeader>
                  <Form {...updateForm}>
                    <form onSubmit={updateForm.handleSubmit(handleAddUpdate)} className="space-y-4">
                      <Tabs value={updateActiveTab} onValueChange={(v) => setUpdateActiveTab(v as any)}>
                        <UpdateLocaleTabs form={updateForm} onTranslated={applyUpdateTranslations} />
                      </Tabs>

                      <UpdateMediaFields
                        idPrefix="add-update"
                        image={updateImage}
                        onImageChange={setUpdateImage}
                        videoUrl={updateForm.watch('videoUrl') ?? ''}
                        onVideoChange={(url) => updateForm.setValue('videoUrl', url, { shouldDirty: true })}
                        onBusyChange={setUpdateMediaBusy}
                      />

                      {/* The update can go straight out to the people who made it happen:
                          after saving, the email-campaign wizard opens preset to this
                          project's donors. */}
                      <label className="flex items-start justify-between gap-4 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3 cursor-pointer">
                        <span className="space-y-1">
                          <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                            <Mail className="w-4 h-4 text-emerald-700" />
                            {dt("إرسال التحديث كحملة بريد للمتبرعين")}</span>
                          <span className="block text-xs leading-5 text-slate-600">
                            {dt("بعد الحفظ يُفتح معالج الحملات التسويقية مضبوطًا على كل من تبرّع لهذا المشروع: تختار القالب، وتُنشأ الحملة في «الحملات التسويقية» لتراجعها وترسلها.")}</span>
                        </span>
                        <Switch checked={sendUpdateAsCampaign} onCheckedChange={setSendUpdateAsCampaign} />
                      </label>


                      <div className="flex justify-end gap-3 mt-6">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => {
                            setIsUpdateDialogOpen(false);
                            updateForm.reset();
                            setUpdateImage('');
                            setUpdateActiveTab('ar');
                          }}
                        >
                          {dt("إلغاء")}</Button>
                        <Button
                          type="submit"
                          className="gap-2"
                          disabled={updateLoading || updateMediaBusy}
                        >
                          {(updateLoading || updateMediaBusy) && (
                            <Loader2 className="w-4 h-4 animate-spin" />
                          )}
                          {dt("إضافة التحديث")}</Button>
                      </div>
                    </form>
                  </Form>
                </DialogContent>
              </Dialog>
            </div>

            {/* Updates  a grid of post cards, newest first. */}
            <div className="p-5">
              {updates.length ? (
                <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  {updates.map((update) => (
                    <UpdateCard
                      key={update.id}
                      update={update}
                      dateLabel={format(new Date(update.createdAt), 'PPP', { locale: getDateLocale(locale) })}
                      onSend={() => router.push(`/dashboard/communication/campaigns/new?updateId=${update.id}`)}
                      onEdit={() => openEditDialog(update)}
                      onDelete={() => handleDeleteUpdate(update.id)}
                    />
                  ))}
                </div>
              ) : (
                <div className="flex flex-col items-center gap-3 rounded-xl border-2 border-dashed border-slate-200 px-6 py-10 text-center">
                  <span className="grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-400">
                    <Newspaper className="h-6 w-6" />
                  </span>
                  <div className="space-y-1">
                    <p className="font-semibold text-slate-800">{dt("لا توجد إنجازات بعد")}</p>
                    <p className="text-sm text-slate-500">{dt("أضف أول تحديث بصورة أو فيديو ليرى المتبرعون أثر عطائهم.")}</p>
                  </div>
                  <Button type="button" variant="outline" className="gap-2" onClick={() => setIsUpdateDialogOpen(true)}>
                    <Plus className="w-4 h-4" />
                    {dt("إضافة تحديث")}</Button>
                </div>
              )}
            </div>
          </Card>

          {/* Actions */}
          <div className="flex justify-end gap-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => router.push('/dashboard/campaigns')}
            >
              {dt("إلغاء")}</Button>
            <Button
              type="submit"
              className="bg-brand hover:bg-brand-dark"
              disabled={saving}
            >
              {saving && <Loader2 className="w-4 h-4 me-2 animate-spin" />}
              {dt("حفظ التغييرات")}</Button>
          </div>
        </form>
      </Form>

      {/* Edit Update Dialog */}
      <Dialog open={isEditUpdateDialogOpen} onOpenChange={setIsEditUpdateDialogOpen}>
        <DialogContent className="sm:max-w-[700px] max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{dt("تعديل التحديث")}</DialogTitle>
          </DialogHeader>
          {selectedUpdate && (
            <Form {...updateForm}>
              <form onSubmit={updateForm.handleSubmit((data) => handleEditUpdate(selectedUpdate.id, data))} className="space-y-4">
                <Tabs value={updateActiveTab} onValueChange={(v) => setUpdateActiveTab(v as any)}>
                  <UpdateLocaleTabs form={updateForm} onTranslated={applyUpdateTranslations} />
                </Tabs>

                <UpdateMediaFields
                        idPrefix="edit-update"
                        image={updateImage}
                        onImageChange={setUpdateImage}
                        videoUrl={updateForm.watch('videoUrl') ?? ''}
                        onVideoChange={(url) => updateForm.setValue('videoUrl', url, { shouldDirty: true })}
                        onBusyChange={setUpdateMediaBusy}
                      />

                <div className="flex justify-end gap-3 mt-6">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => {
                      setIsEditUpdateDialogOpen(false);
                      setSelectedUpdate(null);
                      setUpdateImage('');
                      setUpdateActiveTab('ar');
                    }}
                  >
                    {dt("إلغاء")}</Button>
                  <Button
                    type="submit"
                    className="gap-2"
                    disabled={updateLoading || updateMediaBusy}
                  >
                    {(updateLoading || updateMediaBusy) && (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    )}
                    {dt("حفظ التغييرات")}</Button>
                </div>
              </form>
            </Form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

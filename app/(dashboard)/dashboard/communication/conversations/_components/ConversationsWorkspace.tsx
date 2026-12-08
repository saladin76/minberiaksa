"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { dt } from "@/lib/dashboard/i18n";
import { useViewUserProfile } from "@/context/ViewUserProfileContext";
import { InboxAttachments, type InboxAttachment } from "../../inbox/_components/InboxAttachments";
import { InboxMedia } from "../../inbox/_components/InboxMedia";
import { whatsappRichText } from "@/lib/communication/whatsapp-rich-text";
import { messageReason, messageState } from "@/lib/dashboard/donor-file-messages";
import { REASON_LABEL } from "@/components/dashboard/donor-file/message-labels";
import { inboxAlertsEnabled, notificationPermission, requestNotificationPermission, setInboxAlertsEnabled } from "@/lib/communication/inbox-alerts";

type QuickReply = { id: string; language: string; title: string; body: string };
type SendableTemplate = { id: string; name: string; language: string; preview: string; opener?: boolean };
const TEMPLATE_ERRORS: Record<string, string> = {
  DO_NOT_CONTACT: "هذا المتبرع طلب عدم التواصل.",
  TEMPLATE_NEEDS_DATA: "هذا القالب يحتاج بيانات غير موجودة في المحادثة (مثل تفاصيل تبرع). اختر قالباً آخر.",
  TEMPLATE_NOT_APPROVED: "هذا القالب غير معتمد لدى Meta لهذا الرقم.",
  MARKETING_OPTED_OUT: "هذا المتبرع أوقف الرسائل التسويقية؛ يمكن إرسال قالب خدمي فقط.",
};

type Lang = "ar" | "tr" | "fr" | "en";
type View = "all" | "mine" | "unread" | "done" | "spam";
type Conversation = {
  id: string; phone: string; name: string | null; language: Lang; assigneeId: string | null; assigneeName: string | null;
  status: "OPEN" | "DONE" | "SPAM"; unreadCount: number; lastMessageAt: string | null; lastPreview: string; lastDirection: "in" | "out" | null; windowExpiresAt: string | null;
};
type Counts = Record<Lang | "all" | "mine", number>;
type Preview = { header: { type: string; text?: string | null } | null; footerText: string | null; buttons: Array<{ type: string; text: string; url?: string | null; phoneNumber?: string | null; index: number }> };
type Sender = { kind: "staff" | "auto" | "campaign" | "app"; name: string | null };
type TimelineItem = { id: string; kind: "inbound" | "outbound" | "status"; at: string | null; text: string | null; status: string | null; whatsappPreview?: Preview | null; sender?: Sender | null; error?: string | null; canRetry?: boolean; media?: { kind: string; mediaId: string | null; mimeType: string | null; filename: string | null; caption: string | null } | null };
type Detail = { id: string; phone: string; timeline: TimelineItem[]; donor: { userId?: string | null; name: string | null; doNotContact: boolean; totalDonations?: number | null } | null; hasMore: boolean; oldestAt: string | null };
type ReplyWindow = { open: boolean; remainingMs: number };

const LANGS: Array<{ key: Lang; label: string; flag: string }> = [
  { key: "ar", label: "العربية", flag: "🇸🇦" }, { key: "tr", label: "التركية", flag: "🇹🇷" },
  { key: "fr", label: "الفرنسية", flag: "🇫🇷" }, { key: "en", label: "الإنجليزية", flag: "🇬🇧" },
];
const API = "/api/dashboard/communication/inbox";
/** One page of the list; a full page means there may be older conversations behind it. */
const LIST_PAGE = 50;
const stamp = (m: TimelineItem) => (m.at ? Date.parse(m.at) || 0 : Number.MAX_SAFE_INTEGER);
/** Adds a page to the messages already loaded and returns them all, oldest first. */
function keep(seen: Map<string, TimelineItem>, page: TimelineItem[]): TimelineItem[] {
  for (const m of page) seen.set(m.id, m);
  return [...seen.values()].sort((a, b) => stamp(a) - stamp(b));
}
/** A name with no letter in it (".", "-", "?") is not a name: show the number (mobile review, 2026-11-21). */
const displayName = (c: Conversation): string => (c.name && /\p{L}/u.test(c.name) ? c.name : c.phone);
const initials = (c: Conversation) => displayName(c).replace(/^\+/, "").split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase();
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
function shortTime(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  if (sameDay(d, now)) return d.toLocaleTimeString("ar-u-nu-latn", { hour: "2-digit", minute: "2-digit" });
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (sameDay(d, y)) return dt("أمس");
  return d.toLocaleDateString("ar-u-nu-latn", { day: "numeric", month: "short" });
}
function Ticks({ status }: { status: string | null }) {
  const s = (status || "").toUpperCase();
  if (s === "FAILED" || s === "BOUNCED") return <span className="text-red-600" title={dt("فشل الإرسال")}>⚠</span>;
  if (s === "READ" || s === "REPLIED") return <span className="text-sky-500" title={dt("قُرئت")}>✓✓</span>;
  if (s === "DELIVERED") return <span className="text-slate-400" title={dt("وصلت")}>✓✓</span>;
  // Skipped or still queued: it has not left, so it gets no tick (it used to show the "sent" tick).
  if (messageState(s) === "skipped") return <span className="text-amber-700" title={dt("لم تُرسل")}>⊘</span>;
  if (messageState(s) === "pending") return <span className="text-slate-400" title={dt("قيد الإرسال")}>🕓</span>;
  return <span className="text-slate-400" title={dt("أُرسلت")}>✓</span>;
}
/** Message text as the donor sees it in WhatsApp: bold, italic, strike, and links that open. */
function RichText({ text }: { text: string }) {
  return (
    <p className="whitespace-pre-wrap break-words" dir="auto" data-rich-text>
      {whatsappRichText(text).map((part, i) => part.href
        ? <a key={i} href={part.href} target="_blank" rel="noopener noreferrer" dir="ltr" className="break-all text-sky-700 underline">{part.text}</a>
        : part.bold ? <b key={i}>{part.text}</b> : part.italic ? <i key={i}>{part.text}</i> : part.strike ? <s key={i}>{part.text}</s>
        : part.mono ? <code key={i} className="rounded bg-black/5 px-1 font-mono text-[0.9em]">{part.text}</code> : <span key={i}>{part.text}</span>)}
    </p>
  );
}
const SENDER_LABEL: Record<Sender["kind"], string> = {
  get staff() { return dt("الفريق"); },
  get auto() { return dt("رسالة آلية"); },
  get campaign() { return dt("حملة"); },
  get app() { return dt("من تطبيق واتساب"); },
};

export function ConversationsWorkspace({ currentUserId }: { currentUserId: string | null }) {
  const { openUserProfile } = useViewUserProfile();
  const [lang, setLang] = useState<Lang | "all">("all");
  const [view, setView] = useState<View>("all");
  const [q, setQ] = useState(""), [query, setQuery] = useState("");
  const [items, setItems] = useState<Conversation[]>([]);
  const [counts, setCounts] = useState<Counts | null>(null);
  const [listError, setListError] = useState("");
  // Older conversations, loaded on request behind the live first page (page-by-page review, 2026-12-07).
  const [extra, setExtra] = useState<Conversation[]>([]), [canLoadMore, setCanLoadMore] = useState(false), [moreBusy, setMoreBusy] = useState(false);
  const extraCount = useRef(0);
  // The site's WhatsApp number: lets the team write first to a donor who has no conversation yet (owner, 2026-12-07).
  const [senderId, setSenderId] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Opened from a donor's profile (?phone=…): search that number and open its conversation (2026-11-20).
  const [wantedPhone, setWantedPhone] = useState("");
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("phone")?.replace(/\D/g, "") ?? "";
    if (wanted.length >= 6) { setWantedPhone(wanted); setQ(wanted); setQuery(wanted); }
  }, []);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [replyWindow, setReplyWindow] = useState<ReplyWindow | null>(null);
  const [draft, setDraft] = useState(""), [attachment, setAttachment] = useState<InboxAttachment | null>(null);
  const [recording, setRecording] = useState(false), [sending, setSending] = useState(false), [notice, setNotice] = useState("");
  // Phone layout (2026-11-21): the conversation tools and the attachment buttons fold away so the messages and the text box keep the screen.
  const [showTools, setShowTools] = useState(false);
  const [showAttach, setShowAttach] = useState(false);
  const [staff, setStaff] = useState<Array<{ id: string; name: string }>>([]);
  const bottomRef = useRef<HTMLDivElement>(null);
  // What was typed in each conversation and not sent, kept while the page is open: going back to the list no longer loses it.
  const drafts = useRef(new Map<string, string>()), draftRef = useRef(""), draftBox = useRef<HTMLTextAreaElement>(null);
  const [detailError, setDetailError] = useState(false), [retrying, setRetrying] = useState<string | null>(null);
  // The open conversation stays on screen even when it leaves the current list (e.g. marked done).
  const [pinned, setPinned] = useState<Conversation | null>(null);
  const shown = useMemo(() => (extra.length ? [...items, ...extra.filter((e) => !items.some((c) => c.id === e.id))] : items), [items, extra]);
  const listed = useMemo(() => shown.find((c) => c.id === activeId) ?? null, [shown, activeId]);
  useEffect(() => { if (listed) setPinned(listed); else if (!activeId) setPinned(null); }, [listed, activeId]);
  const active = listed ?? (pinned && pinned.id === activeId ? pinned : null);
  const activeLang = active?.language ?? null;
  // A full number typed in the search that has no conversation: offer to start one (sent as an approved template).
  const newPhone = useMemo(() => {
    const digits = /^[+\d\s()-]+$/.test(query) ? query.replace(/\D/g, "").replace(/^00/, "") : "";
    if (digits.length < 10 || digits.length > 15 || !senderId) return "";
    return shown.some((c) => c.phone.replace(/\D/g, "") === digits) ? "" : digits;
  }, [query, shown, senderId]);
  const startConversation = () => {
    if (!newPhone || !senderId) return;
    const c: Conversation = { id: `${senderId}:+${newPhone}`, phone: `+${newPhone}`, name: null, language: lang === "all" ? "ar" : lang, assigneeId: null, assigneeName: null, status: "OPEN", unreadCount: 0, lastMessageAt: null, lastPreview: "", lastDirection: null, windowExpiresAt: null };
    setPinned(c); setActiveId(c.id);
  };

  // Alerts (sound, browser notification, tab title) are raised by the dashboard layout; this is the per-device switch.
  const [alertsOn, setAlertsOn] = useState(true), [notifyPerm, setNotifyPerm] = useState<string>("default");
  useEffect(() => { setAlertsOn(inboxAlertsEnabled()); setNotifyPerm(notificationPermission()); }, []);

  // Team quick replies for the open conversation's language.
  const [quick, setQuick] = useState<QuickReply[]>([]), [showQuick, setShowQuick] = useState(false), [qTitle, setQTitle] = useState(""), [qBody, setQBody] = useState("");
  const loadQuick = useCallback(async (lang: string) => {
    try { const r = await fetch(`${API}/quick-replies?language=${encodeURIComponent(lang)}`, { cache: "no-store" }); if (r.ok) setQuick(((await r.json()) as { replies: QuickReply[] }).replies); } catch { /* keep the last list */ }
  }, []);
  useEffect(() => { setShowQuick(false); if (activeLang) void loadQuick(activeLang); }, [activeLang, loadQuick]);

  // Approved templates: the only way back to a donor after the 24-hour window.
  const [tplOpen, setTplOpen] = useState(false), [tplList, setTplList] = useState<SendableTemplate[] | null>(null), [tplBusy, setTplBusy] = useState(false);
  // The greeting is the way back to a donor at any time; it carries the donor's name, typed here when we have none.
  const [tplBlocked, setTplBlocked] = useState<string | null>(null), [tplName, setTplName] = useState(""), [tplFailed, setTplFailed] = useState(false);
  useEffect(() => { setTplOpen(false); setTplList(null); setTplBlocked(null); setTplName(""); setTplFailed(false); }, [activeId]);
  const openTemplates = async (typedName?: string) => {
    if (!active) return;
    const id = active.id; setTplList(null); setTplFailed(false);
    const name = (typedName ?? tplName).trim() || (active.name && /\p{L}/u.test(active.name) ? active.name : "") || detailRef.current?.donor?.name || "";
    try {
      const r = await fetch(`${API}/templates?conversation=${encodeURIComponent(id)}&language=${active.language}&name=${encodeURIComponent(name)}`, { cache: "no-store" });
      const d = (await r.json().catch(() => ({}))) as { templates?: SendableTemplate[]; openerBlocked?: string | null; error?: string };
      if (activeIdRef.current !== id) return;
      if (!r.ok) { setTplFailed(true); setTplList([]); setNotice(dt(TEMPLATE_ERRORS[d.error ?? ""] ?? "تعذّر تحميل القوالب.")); return; }
      setTplList(d.templates ?? []); setTplBlocked(d.openerBlocked ?? null); if (name && !tplName) setTplName(name);
    } catch { setTplFailed(true); setTplList([]); setNotice(dt("تعذّر تحميل القوالب.")); }
  };
  const sendTemplate = async (t: SendableTemplate) => {
    if (!active || tplBusy) return;
    if (!window.confirm(dt("إرسال القالب «{0}» إلى {1}؟", [t.name, displayName(active)]))) return;
    setTplBusy(true); setNotice("");
    try {
      const r = await fetch(`${API}/${encodeURIComponent(active.id)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "template", templateId: t.id, language: active.language, name: tplName.trim() || active.name }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string };
      if (!r.ok) { setNotice(dt(TEMPLATE_ERRORS[d.error ?? ""] ?? "تعذّر إرسال القالب.") + (TEMPLATE_ERRORS[d.error ?? ""] ? "" : ` (${d.error ?? r.status})`)); return; }
      setTplOpen(false); setNotice(dt("أُرسلت الرسالة. يُفتح الرد الحر عندما يجيب المتبرع.")); await loadDetail(active.id); await loadList();
    } finally { setTplBusy(false); }
  };

  useEffect(() => { const t = setTimeout(() => setQuery(q.trim()), 350); return () => clearTimeout(t); }, [q]);
  useEffect(() => { fetch(`${API}/conversations/staff`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : { staff: [] })).then((d: { staff?: Array<{ id: string; name: string }> }) => setStaff(d.staff ?? [])).catch(() => undefined); }, []);

  const loadList = useCallback(async () => {
    const p = new URLSearchParams({ language: lang, view, ...(query ? { q: query } : {}) });
    try {
      const r = await fetch(`${API}/conversations?${p}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as { conversations: Conversation[]; counts: Counts; senderId?: string | null };
      setItems(d.conversations); setCounts(d.counts); setListError(""); setSenderId(d.senderId ?? null);
      if (!extraCount.current) setCanLoadMore(d.conversations.length >= LIST_PAGE);
    } catch { setListError(dt("تعذّر تحميل المحادثات")); }
  }, [lang, view, query]);
  useEffect(() => { extraCount.current = 0; setExtra([]); setCanLoadMore(false); }, [lang, view, query]);
  const loadMoreConversations = async () => {
    const last = shown[shown.length - 1];
    if (!last?.lastMessageAt || moreBusy) return;
    setMoreBusy(true);
    try {
      const p = new URLSearchParams({ language: lang, view, before: last.lastMessageAt, ...(query ? { q: query } : {}) });
      const r = await fetch(`${API}/conversations?${p}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as { conversations: Conversation[] };
      extraCount.current += d.conversations.length;
      setExtra((prev) => [...prev, ...d.conversations.filter((c) => !prev.some((e) => e.id === c.id))]);
      setCanLoadMore(d.conversations.length >= LIST_PAGE);
    } catch { setListError(dt("تعذّر تحميل المحادثات")); }
    finally { setMoreBusy(false); }
  };
  useEffect(() => { void loadList(); const t = setInterval(() => void loadList(), 10_000); return () => clearInterval(t); }, [loadList]);
  useEffect(() => {
    if (!wantedPhone) return;
    const hit = items.find((c) => String(c.phone).replace(/\D/g, "").endsWith(wantedPhone.slice(-9)));
    if (hit) { setActiveId(hit.id); setWantedPhone(""); }
  }, [items, wantedPhone]);

  // Every message loaded for the open conversation: the live last page plus the earlier pages asked for.
  const activeIdRef = useRef<string | null>(null), seen = useRef(new Map<string, TimelineItem>()), olderLoaded = useRef(false);
  const [earlierBefore, setEarlierBefore] = useState<string | null>(null), [earlierBusy, setEarlierBusy] = useState(false);
  const loadDetail = useCallback(async (id: string) => {
    try {
      const r = await fetch(`${API}/${encodeURIComponent(id)}?limit=60`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      // A first load that fails is said so, with a way to try again; a failed refresh keeps the last good view.
      if (!r.ok) { if (activeIdRef.current === id && !seen.current.size) setDetailError(true); return; }
      const d = (await r.json()) as { conversation: Detail; replyWindow: ReplyWindow };
      // A slow answer for a conversation the operator has already left must not replace the open one.
      if (activeIdRef.current !== id) return;
      setDetail({ ...d.conversation, timeline: keep(seen.current, d.conversation.timeline) }); setReplyWindow(d.replyWindow);
      setDetailError(false);
      if (!olderLoaded.current) setEarlierBefore(d.conversation.hasMore ? d.conversation.oldestAt : null);
    } catch { if (activeIdRef.current === id && !seen.current.size) setDetailError(true); }
  }, []);
  const loadEarlier = async () => {
    const id = activeIdRef.current;
    if (!id || !earlierBefore || earlierBusy) return;
    setEarlierBusy(true);
    try {
      const r = await fetch(`${API}/${encodeURIComponent(id)}?limit=60&before=${encodeURIComponent(earlierBefore)}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(String(r.status));
      const d = (await r.json()) as { conversation: Detail };
      if (activeIdRef.current !== id) return;
      olderLoaded.current = true;
      setDetail((cur) => (cur ? { ...cur, timeline: keep(seen.current, d.conversation.timeline) } : cur));
      setEarlierBefore(d.conversation.hasMore && d.conversation.oldestAt && d.conversation.oldestAt !== earlierBefore ? d.conversation.oldestAt : null);
    } catch { setNotice(dt("تعذّر تحميل الرسائل الأقدم.")); }
    finally { setEarlierBusy(false); }
  };
  // The list loader changes with every filter and search; the open conversation must not reload (and lose its draft) because of that.
  const loadListRef = useRef(loadList);
  useEffect(() => { loadListRef.current = loadList; }, [loadList]);
  useEffect(() => { draftRef.current = draft; }, [draft]);
  useEffect(() => {
    activeIdRef.current = activeId; seen.current = new Map(); olderLoaded.current = false; setEarlierBefore(null);
    if (!activeId) return;
    setDetail(null); setDetailError(false); setReplyWindow(null); setDraft(drafts.current.get(activeId) ?? ""); setAttachment(null); setNotice("");
    void loadDetail(activeId);
    void fetch(`${API}/conversations`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: activeId, read: true }) }).then(() => { window.dispatchEvent(new Event("whatsapp-inbox-updated")); return loadListRef.current(); }).catch(() => undefined);
    const t = setInterval(() => void loadDetail(activeId), 5_000), kept = drafts.current;
    return () => { clearInterval(t); if (draftRef.current.trim()) kept.set(activeId, draftRef.current); else kept.delete(activeId); };
  }, [activeId, loadDetail]);
  // The text box grows with what is typed, up to about five lines, then scrolls: a new line is seen, not hidden.
  useEffect(() => {
    const box = draftBox.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${Math.min(box.scrollHeight, 128)}px`;
  }, [draft, activeId, replyWindow?.open]);
  const detailRef = useRef<Detail | null>(null);
  useEffect(() => { detailRef.current = detail; }, [detail]);
  // Window closed: the ways to write are loaded at once, so the operator sees the send button, not a hunt for it.
  const closedFor = detail && replyWindow && !replyWindow.open && !detail.donor?.doNotContact ? detail.id : null, tplLanguage = active?.language ?? null;
  useEffect(() => {
    if (closedFor && tplLanguage) void openTemplates();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reloads only when the conversation or its language changes
  }, [closedFor, tplLanguage]);
  // Follow the newest message; loading earlier ones must not throw the reader back to the bottom.
  const newestId = detail?.timeline[detail.timeline.length - 1]?.id ?? null;
  useEffect(() => { bottomRef.current?.scrollIntoView({ block: "end" }); }, [newestId]);

  const patch = async (body: Record<string, unknown>) => {
    if (!activeId) return;
    const saved = await fetch(`${API}/conversations`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: activeId, ...body }) }).then((r) => r.ok).catch(() => false);
    // A change that did not reach the server is said so, not shown as done.
    if (!saved) { setNotice(dt("تعذّر حفظ التغيير على المحادثة. حاول مرة أخرى.")); return; }
    setNotice("");
    // Reflect the change at once on the pinned copy (it may no longer be in the filtered list).
    setPinned((p) => (p && p.id === activeId ? {
      ...p,
      ...(typeof body.language === "string" ? { language: body.language as Lang } : {}),
      ...(typeof body.status === "string" ? { status: body.status as "OPEN" | "DONE" | "SPAM" } : {}),
      ...(body.unassign ? { assigneeId: null, assigneeName: null } : {}),
      ...(body.assignToMe ? { assigneeId: currentUserId } : {}),
      ...(typeof body.assigneeId === "string" ? { assigneeId: body.assigneeId, assigneeName: (body.assigneeName as string | null) ?? null } : {}),
    } : p));
    await loadList();
  };

  const send = async () => {
    if (!activeId || sending || recording || (!draft.trim() && !attachment)) return;
    setSending(true); setNotice("");
    try {
      let res: Response;
      if (attachment) {
        const form = new FormData(); const audio = attachment.voice || attachment.file.type.startsWith("audio/");
        form.set("file", attachment.file); form.set("voice", String(attachment.voice)); form.set("body", audio ? "" : draft.trim());
        res = await fetch(`${API}/${encodeURIComponent(activeId)}/media`, { method: "POST", body: form });
      } else {
        res = await fetch(`${API}/${encodeURIComponent(activeId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reply", body: draft.trim() }) });
      }
      if (res.ok) { setDraft(""); drafts.current.delete(activeId); setAttachment(null); await loadDetail(activeId); await loadList(); }
      else {
        const e = (await res.json().catch(() => ({}))) as { error?: string };
        setNotice(e.error === "REPLY_WINDOW_CLOSED" ? dt("انتهت نافذة الـ24 ساعة: لا يمكن الرد إلا بقالب معتمد.") : dt("تعذّر الإرسال") + (e.error ? ` (${e.error})` : ""));
      }
    } finally { setSending(false); }
  };

  const retry = async (m: TimelineItem) => {
    if (!activeId || retrying) return;
    if (!window.confirm(dt("إعادة إرسال هذه الرسالة إلى المتبرع الآن؟"))) return;
    setRetrying(m.id); setNotice("");
    try {
      const r = await fetch(`${API}/${encodeURIComponent(activeId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "retry", itemId: m.id }) });
      const d = (await r.json().catch(() => ({}))) as { error?: string; message?: string };
      setNotice(r.ok ? dt("أُعيد إرسال الرسالة؛ تابع حالتها هنا.") : `${dt("لم تُرسل الرسالة")}: ${d.message || d.error || r.status}`);
      await loadDetail(activeId);
    } catch { setNotice(dt("تعذّر الاتصال. لم يُعد إرسال الرسالة.")); }
    finally { setRetrying(null); }
  };
  const windowShort = replyWindow?.open ? `${Math.floor(replyWindow.remainingMs / 3_600_000)}:${String(Math.floor((replyWindow.remainingMs % 3_600_000) / 60_000)).padStart(2, "0")}` : dt("مغلقة");
  const windowLabel = replyWindow?.open ? dt("نافذة الرد مفتوحة: متبقٍّ {0}", [`${Math.floor(replyWindow.remainingMs / 3_600_000)}:${String(Math.floor((replyWindow.remainingMs % 3_600_000) / 60_000)).padStart(2, "0")}`]) : dt("نافذة الرد مغلقة");

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[420px] overflow-hidden rounded-xl border bg-white md:h-[calc(100vh-7rem)] md:min-h-[520px]" dir="rtl">
      {/* ── conversation list ── */}
      <aside className={`${activeId ? "hidden md:flex" : "flex"} w-full flex-col border-l md:w-[380px] md:min-w-[380px]`}>
        <div className="space-y-2 border-b p-3">
          <div className="flex gap-1 overflow-x-auto text-xs">
            <button type="button" onClick={() => setLang("all")} className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1 min-h-9 md:min-h-0 ${lang === "all" ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>{dt("الكل")}{counts?.all ? ` · ${counts.all}` : ""}</button>
            {LANGS.map((l) => (
              <button key={l.key} type="button" onClick={() => setLang(l.key)} className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-3 py-1 min-h-9 md:min-h-0 ${lang === l.key ? "bg-emerald-700 text-white" : "bg-slate-100"}`}>
                {l.flag} {dt(l.label)}{counts?.[l.key] ? <b className="ms-1 rounded-full bg-emerald-500 px-1.5 text-white">{counts[l.key]}</b> : null}
              </button>))}
          </div>
          <div className="flex gap-1 text-xs">
            {(["all", "mine", "unread", "done", "spam"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)} className={`rounded px-2 py-1 ${view === v ? "bg-slate-800 text-white" : "text-slate-600 hover:bg-slate-100"}`}>
                {v === "all" ? dt("المفتوحة") : v === "mine" ? dt("المعيّنة لي") : v === "unread" ? dt("غير المقروءة") : v === "done" ? dt("المنتهية") : dt("المزعجة")}{v === "mine" && counts?.mine ? ` · ${counts.mine}` : ""}
              </button>))}
          </div>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={dt("بحث بالاسم أو الرقم أو نص الرسالة")} className="w-full rounded-lg bg-slate-100 px-3 py-2 text-sm outline-none" />
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
            <button type="button" onClick={() => { const v = !alertsOn; setInboxAlertsEnabled(v); setAlertsOn(v); }} className="rounded px-2 py-1 hover:bg-slate-100">{alertsOn ? `🔔 ${dt("التنبيهات مفعّلة")}` : `🔕 ${dt("التنبيهات متوقفة")}`}</button>
            {alertsOn && notifyPerm === "default" ? <button type="button" onClick={async () => setNotifyPerm(await requestNotificationPermission())} className="rounded bg-emerald-50 px-2 py-1 text-emerald-800">{dt("تفعيل إشعارات المتصفح")}</button> : null}
            {alertsOn && notifyPerm === "denied" ? <span>{dt("إشعارات المتصفح محجوبة من إعدادات المتصفح")}</span> : null}
          </div>
        </div>
        <ul className="flex-1 overflow-y-auto">
          {listError && <li className="p-4 text-sm text-red-700">{listError}</li>}
          {newPhone ? <li className="border-b bg-emerald-50 p-3 text-center"><p className="text-xs text-slate-600">{dt("لا توجد محادثة مع هذا الرقم. تأكد أنه مكتوب بمفتاح الدولة.")}</p><button type="button" data-start-conversation onClick={startConversation} className="mt-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-bold text-white"><span>{dt("بدء محادثة مع")}</span> <span dir="ltr">+{newPhone}</span></button></li> : null}
          {!listError && shown.length === 0 && !newPhone && <li className="p-6 text-center text-sm text-slate-500">{dt("لا محادثات هنا")}</li>}
          {shown.map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => setActiveId(c.id)} className={`flex w-full items-center gap-3 border-b px-3 py-2.5 text-start hover:bg-slate-50 ${c.id === activeId ? "bg-emerald-50" : ""}`}>
                <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-emerald-100 text-sm font-bold text-emerald-800">{initials(c)}</span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <b className="truncate text-sm" dir="auto">{displayName(c)}</b>
                    <span className={`shrink-0 text-[11px] ${c.unreadCount ? "font-bold text-emerald-600" : "text-slate-400"}`}>{shortTime(c.lastMessageAt)}</span>
                  </span>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs text-slate-500" dir="auto">{c.lastDirection === "out" ? <span className="text-slate-400">{dt("أنت:")} </span> : null}{c.lastPreview || "—"}</span>
                    {c.unreadCount ? <span className="grid h-5 min-w-5 place-items-center rounded-full bg-emerald-500 px-1 text-[11px] font-bold text-white">{c.unreadCount}</span> : null}
                  </span>
                  {c.assigneeName ? <span className="mt-0.5 inline-block rounded bg-slate-100 px-1.5 text-[10px] text-slate-600">👤 {c.assigneeName}</span> : null}
                </span>
              </button>
            </li>))}
          {canLoadMore && shown.length > 0 ? <li className="p-3 text-center"><button type="button" data-load-more-conversations disabled={moreBusy} onClick={() => void loadMoreConversations()} className="rounded-lg bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-200 disabled:opacity-50">{moreBusy ? dt("جارٍ التحميل…") : dt("عرض محادثات أقدم")}</button></li> : null}
        </ul>
      </aside>

      {/* ── conversation ── */}
      <section className={`${activeId ? "flex" : "hidden md:flex"} min-w-0 flex-1 flex-col bg-[#efeae2]`}>
        {!active ? (
          <div className="m-auto text-center text-sm text-slate-500"><p className="text-base font-bold text-slate-700">{dt("اختر محادثة")}</p><p>{dt("المحادثات مصنّفة حسب اللغة، ويمكن تعيين كل محادثة لموظف.")}</p></div>
        ) : (<>
          <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b bg-white px-2 py-1.5 md:px-3 md:py-2" data-conversation-header>
            <button type="button" onClick={() => setActiveId(null)} className="rounded px-2 py-1 text-lg md:hidden" aria-label={dt("رجوع")}>→</button>
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-emerald-100 text-sm font-bold text-emerald-800 md:h-10 md:w-10">{initials(active)}</span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1.5">
                <b className="min-w-0 truncate text-sm" dir="auto">{displayName(active)}</b>
                {detail?.donor?.userId ? <button type="button" data-open-donor onClick={() => void openUserProfile(detail.donor!.userId!)} className="shrink-0 whitespace-nowrap rounded bg-emerald-50 px-1.5 py-0.5 text-[11px] font-bold text-emerald-800 hover:bg-emerald-100">{dt("ملف المتبرع")}</button> : null}
              </span>
              <span className="text-xs text-slate-500" dir="ltr">{active.phone}</span>
              {detail?.donor?.doNotContact ? <span className="ms-2 rounded bg-red-100 px-1.5 text-[10px] text-red-700">{dt("طلب عدم التواصل")}</span> : null}
              {detail && !detail.donor?.userId ? <span className="ms-2 text-[10px] text-slate-400">{dt("غير مرتبط بمتبرع")}</span> : null}
            </span>
            <span className={`shrink-0 whitespace-nowrap rounded-full px-2 py-1 text-[11px] ${replyWindow?.open ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`} title={windowLabel} data-window>⏱ <span className="md:hidden">{windowShort}</span><span className="hidden md:inline">{windowLabel}</span></span>
            <button type="button" onClick={() => setShowTools((v) => !v)} className={`grid h-9 w-9 place-items-center rounded-full text-lg md:hidden ${showTools ? "bg-slate-200" : "bg-slate-100"}`} aria-expanded={showTools} aria-label={dt("أدوات المحادثة")}>⋯</button>
            <div className={`${showTools ? "flex" : "hidden"} w-full flex-wrap items-center gap-2 md:flex md:w-auto`}>
            <select value={active.language} onChange={(e) => void patch({ language: e.target.value })} className="min-w-0 flex-1 basis-[45%] md:basis-auto rounded border px-1 py-1 text-xs md:flex-none" aria-label={dt("اللغة")}>
              {LANGS.map((l) => <option key={l.key} value={l.key}>{l.flag} {dt(l.label)}</option>)}
            </select>
            <select value={active.assigneeId ?? ""} onChange={(e) => { const v = e.target.value; if (!v) void patch({ unassign: true }); else if (v === currentUserId) void patch({ assignToMe: true }); else void patch({ assigneeId: v, assigneeName: staff.find((s) => s.id === v)?.name ?? null }); }} className="min-w-0 flex-1 basis-[45%] md:basis-auto rounded border px-1 py-1 text-xs md:max-w-[150px] md:flex-none" aria-label={dt("المسؤول")}>
              <option value="">{dt("بلا مسؤول")}</option>
              {currentUserId && !staff.some((s) => s.id === currentUserId) ? <option value={currentUserId}>{dt("أنا")}</option> : null}
              {staff.map((s) => <option key={s.id} value={s.id}>{s.id === currentUserId ? `${s.name} (${dt("أنا")})` : s.name}</option>)}
            </select>
            <button type="button" onClick={() => void patch({ status: active.status === "DONE" ? "OPEN" : "DONE" })} className={`min-h-9 flex-1 rounded px-2 py-1 text-xs font-bold md:min-h-0 md:flex-none ${active.status === "DONE" ? "bg-slate-200" : "bg-emerald-700 text-white"}`}>{active.status === "DONE" ? dt("إعادة فتح") : dt("تم ✓")}</button>
            <button type="button" data-spam onClick={() => void patch({ status: active.status === "SPAM" ? "OPEN" : "SPAM" })} title={dt("تخفي المحادثة من القائمة دون حظر الرقم")} className="min-h-9 flex-1 rounded bg-slate-100 px-2 py-1 text-xs text-slate-700 hover:bg-slate-200 md:min-h-0 md:flex-none">{active.status === "SPAM" ? dt("إلغاء الإخفاء") : dt("مزعجة")}</button>
            </div>
          </header>

          <div className="flex-1 space-y-1 overflow-y-auto px-2 py-2 md:px-4 md:py-3" data-messages>
            {detail && earlierBefore ? <div className="pb-1 text-center"><button type="button" data-load-earlier disabled={earlierBusy} onClick={() => void loadEarlier()} className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-bold text-slate-700 shadow-sm disabled:opacity-50">{earlierBusy ? dt("جارٍ التحميل…") : dt("عرض رسائل أقدم")}</button></div> : null}
            {!detail ? (detailError ? <div className="space-y-2 p-4 text-center" role="alert" data-detail-error><p className="text-sm text-red-700">{dt("تعذّر فتح المحادثة. تحقق من الاتصال ثم أعد المحاولة.")}</p><button type="button" onClick={() => { setDetailError(false); if (activeId) void loadDetail(activeId); }} className="min-h-9 rounded-lg bg-white px-4 text-xs font-bold text-slate-700 shadow-sm">{dt("إعادة المحاولة")}</button></div> : <p className="text-center text-sm text-slate-500">{dt("جارٍ التحميل…")}</p>) : (() => {
              // Status lines (SENT/DELIVERED/READ) that follow an outgoing message become its ticks.
              const rank: Record<string, number> = { SENT: 1, DELIVERED: 2, READ: 3, REPLIED: 3 };
              const best = new Map<string, string>(); let owner: string | null = null;
              for (const it of detail.timeline) {
                if (it.kind === "outbound") { owner = it.id; best.set(it.id, (it.status || "SENT").toUpperCase()); }
                else if (it.kind === "inbound") owner = null;
                else if (owner && it.status) { const st = it.status.toUpperCase(), cur = best.get(owner) || "SENT";
                  if (/FAIL|BOUNCE/.test(st)) best.set(owner, "FAILED"); else if (cur !== "FAILED" && (rank[st] ?? 0) > (rank[cur] ?? 0)) best.set(owner, st); }
              }
              return detail.timeline.map((m, i) => {
              const prev = detail.timeline[i - 1]; const d = m.at ? new Date(m.at) : null;
              const dayBreak = d && (!prev?.at || !sameDay(new Date(prev.at), d));
              return (
                <div key={m.id}>
                  {dayBreak ? <div className="my-2 text-center"><span className="rounded-md bg-white/80 px-2 py-0.5 text-[11px] text-slate-600 shadow-sm">{d!.toLocaleDateString("ar-u-nu-latn", { weekday: "long", day: "numeric", month: "long" })}</span></div> : null}
                  {m.kind === "status" ? (
                    /FAIL|BOUNCE|ERROR/i.test(m.status || "") ? <p className="text-center text-[11px] text-red-600">⚠ {m.text || m.status}</p> : null
                  ) : (
                    <div className={`flex ${m.kind === "inbound" ? "justify-start" : "justify-end"}`}>
                      <div className={`max-w-[88%] rounded-lg px-3 py-1.5 text-sm shadow-sm md:max-w-[75%] ${m.kind === "inbound" ? "rounded-tr-none bg-white" : messageState(best.get(m.id) ?? m.status) === "failed" || messageState(m.status) === "skipped" ? "rounded-tl-none bg-red-50" : "rounded-tl-none bg-[#d9fdd3]"}`} data-bubble={m.kind}>
                        {m.kind === "outbound" && m.sender && !(m.sender.kind === "staff" && !m.sender.name) ? <span className="mb-0.5 block text-[10px] font-bold text-emerald-900/70" data-sender={m.sender.kind}>{m.sender.kind === "staff" ? m.sender.name : SENDER_LABEL[m.sender.kind]}</span> : null}
                        {m.whatsappPreview?.header?.type === "text" && m.whatsappPreview.header.text ? <b className="mb-1 block" dir="auto" data-template-header>{m.whatsappPreview.header.text}</b> : null}
                        {m.media ? <InboxMedia conversationId={active.id} itemId={m.id} media={m.media} /> : null}
                        {m.text ? <RichText text={m.text} /> : null}
                        {m.whatsappPreview?.footerText ? <span className="mt-1 block text-[11px] text-slate-500" dir="auto">{m.whatsappPreview.footerText}</span> : null}
                        {m.whatsappPreview?.buttons?.length ? <span className="mt-1.5 flex flex-col gap-1 border-t border-black/10 pt-1.5" data-template-buttons>
                          {m.whatsappPreview.buttons.map((b) => b.url && /^https?:\/\//.test(b.url)
                            ? <a key={b.index} href={b.url} target="_blank" rel="noopener noreferrer" className="rounded bg-white/70 px-2 py-1 text-center text-xs font-bold text-sky-700">{b.text} ↗</a>
                            : <span key={b.index} className="rounded bg-white/70 px-2 py-1 text-center text-xs font-bold text-slate-700">{b.text}</span>)}
                        </span> : null}
                        <span className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-slate-500">
                          {d ? d.toLocaleTimeString("ar-u-nu-latn", { hour: "2-digit", minute: "2-digit" }) : ""}{m.kind === "outbound" ? <Ticks status={best.get(m.id) ?? m.status} /> : null}
                        </span>
                        {m.kind === "outbound" && (m.error || m.canRetry) ? <span className="mt-1 block border-t border-red-200 pt-1 text-[11px] text-red-700" data-send-failure>
                          {messageState(m.status) === "skipped" ? dt("لم تُرسل") : dt("لم تصل")}{m.error ? `: ${messageReason(m.error) && messageReason(m.error) !== "other" ? REASON_LABEL[messageReason(m.error)!] : m.error}` : ""}
                          {m.canRetry ? <button type="button" data-retry disabled={retrying !== null} onClick={() => void retry(m)} className="ms-2 inline-flex min-h-8 items-center rounded bg-white px-2 font-bold text-red-700 shadow-sm disabled:opacity-40">{retrying === m.id ? dt("جارٍ الإرسال…") : dt("إعادة الإرسال")}</button> : null}
                        </span> : null}
                      </div>
                    </div>)}
                </div>);
              });
            })()}
            <div ref={bottomRef} />
          </div>

          <footer className="border-t bg-[#f0f2f5] p-2">
            {notice ? <p className="mb-1 flex items-start justify-between gap-2 rounded bg-amber-50 px-2 py-1 text-xs text-amber-800" role="status"><span className="min-w-0 break-words">{notice}</span><button type="button" onClick={() => setNotice("")} aria-label={dt("إغلاق")} className="shrink-0 px-1 font-bold">✕</button></p> : null}
            {replyWindow && !replyWindow.open ? (
              <div className="space-y-2" data-closed-window>
                <p className="rounded-lg bg-amber-50 px-3 py-2 text-center text-xs text-amber-800">{dt("واتساب لا يسمح بالكتابة الحرة إلا خلال 24 ساعة من آخر رسالة للمتبرع. أرسل رسالة الترحيب المعتمدة الآن، وعندما يجيب يُفتح الرد الحر.")}</p>
                {tplList === null ? <p className="p-2 text-center text-xs text-slate-500">{dt("جارٍ التحميل…")}</p> : (() => {
                  const opener = tplList.find((t) => t.opener) ?? null, others = tplList.filter((t) => !t.opener);
                  return (<>
                    {opener ? (
                      <div className="rounded-lg border border-emerald-200 bg-white p-3" data-opener>
                        <div className="flex items-center justify-between gap-2 text-xs"><b className="text-emerald-800">{dt("رسالة فتح المحادثة")}</b><span className="text-[10px] text-slate-400" dir="ltr">{opener.language}</span></div>
                        <p className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap text-xs text-slate-700" dir="auto">{opener.preview}</p>
                        <button type="button" disabled={tplBusy} onClick={() => void sendTemplate(opener)} className="mt-2 w-full rounded-lg bg-emerald-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">{tplBusy ? dt("جارٍ الإرسال…") : dt("إرسال رسالة الترحيب")}</button>
                      </div>
                    ) : tplBlocked === "NEEDS_NAME" ? (
                      <div className="rounded-lg border bg-white p-3 text-xs">
                        <p className="text-slate-700">{dt("رسالة الترحيب تبدأ باسم المتبرع، ولا اسم مسجّل لهذا الرقم. اكتب الاسم لتُجهَّز الرسالة.")}</p>
                        <div className="mt-2 flex gap-2">
                          <input value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={80} dir="auto" placeholder={dt("اسم المتبرع")} className="min-w-0 flex-1 rounded border px-2 py-1.5 text-sm" />
                          <button type="button" disabled={!/\p{L}/u.test(tplName)} onClick={() => void openTemplates(tplName)} className="rounded bg-emerald-700 px-3 py-1.5 font-bold text-white disabled:opacity-40">{dt("تجهيز الرسالة")}</button>
                        </div>
                      </div>
                    ) : tplBlocked === "MARKETING_OPTED_OUT" ? (
                      <p className="rounded-lg bg-red-50 px-3 py-2 text-center text-xs text-red-700">{dt("هذا المتبرع ضغط «إيقاف» على رسائلنا، فلا يمكن بدء المحادثة معه. يُفتح الرد عندما يراسلنا هو.")}</p>
                    ) : tplFailed ? (
                      <button type="button" onClick={() => void openTemplates()} className="w-full rounded-lg bg-slate-200 px-3 py-2 text-xs font-bold text-slate-700">{dt("إعادة المحاولة")}</button>
                    ) : (
                      <p className="rounded-lg bg-slate-100 px-3 py-2 text-center text-xs text-slate-600">{dt("رسالة الترحيب غير معتمدة بلغة هذه المحادثة لهذا الرقم.")}</p>
                    )}
                    {others.length ? (!tplOpen ? (
                      <button type="button" onClick={() => setTplOpen(true)} className="w-full rounded-lg bg-white px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50">{dt("إرسال قالب معتمد")} ({others.length})</button>
                    ) : (
                      <div className="max-h-56 overflow-y-auto rounded-lg border bg-white p-2">
                        <div className="mb-1 flex items-center justify-between text-xs text-slate-500"><span>{dt("القوالب المعتمدة")}</span><button type="button" onClick={() => setTplOpen(false)} aria-label={dt("إغلاق")}>✕</button></div>
                        {others.map((t) => (
                          <div key={t.id} className="border-b py-2 last:border-0">
                            <div className="flex items-center justify-between gap-2"><b className="truncate text-xs" dir="ltr">{t.name}</b><span className="text-[10px] text-slate-400" dir="ltr">{t.language}</span></div>
                            <p className="mt-1 line-clamp-3 whitespace-pre-wrap text-xs text-slate-600" dir="auto">{t.preview}</p>
                            <button type="button" disabled={tplBusy} onClick={() => void sendTemplate(t)} className="mt-1 rounded bg-emerald-700 px-2 py-1 text-xs text-white disabled:opacity-40">{dt("إرسال")}</button>
                          </div>))}
                      </div>
                    )) : null}
                  </>);
                })()}
              </div>
            ) : detail?.donor?.doNotContact ? (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-center text-xs text-red-700">{dt("هذا المتبرع طلب عدم التواصل.")}</p>
            ) : (<>
              {showQuick ? <div className="mb-2 max-h-56 overflow-y-auto rounded-lg border bg-white p-2 text-sm">
                {quick.length === 0 ? <p className="p-2 text-xs text-slate-500">{dt("لا ردود جاهزة لهذه اللغة بعد")}</p> : quick.map((r) => (
                  <div key={r.id} className="flex items-start gap-2 rounded px-2 py-1 hover:bg-slate-50">
                    <button type="button" className="min-w-0 flex-1 text-start" onClick={() => { setDraft(r.body); setShowQuick(false); }}><b className="block truncate text-xs">{r.title}</b><span className="block truncate text-xs text-slate-500" dir="auto">{r.body}</span></button>
                    <button type="button" aria-label={dt("حذف")} className="text-xs text-slate-400 hover:text-red-600" onClick={async () => { await fetch(`${API}/quick-replies?id=${r.id}`, { method: "DELETE" }).catch(() => undefined); if (activeLang) void loadQuick(activeLang); }}>✕</button>
                  </div>))}
                <div className="mt-2 space-y-1 border-t pt-2">
                  <input value={qTitle} onChange={(e) => setQTitle(e.target.value)} maxLength={60} placeholder={dt("عنوان الرد")} className="w-full rounded border px-2 py-1 text-xs" />
                  <textarea value={qBody} onChange={(e) => setQBody(e.target.value)} maxLength={1000} rows={2} placeholder={dt("نص الرد")} dir="auto" className="w-full rounded border px-2 py-1 text-xs" />
                  <button type="button" disabled={!qTitle.trim() || !qBody.trim()} onClick={async () => { if (!activeLang) return; await fetch(`${API}/quick-replies`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ language: activeLang, title: qTitle, body: qBody }) }).catch(() => undefined); setQTitle(""); setQBody(""); void loadQuick(activeLang); }} className="rounded bg-emerald-700 px-2 py-1 text-xs text-white disabled:opacity-40">{dt("حفظ كرد جاهز")}</button>
                </div>
              </div> : null}
              <div className="flex items-end gap-2">
                <button type="button" onClick={() => setShowQuick((v) => !v)} className={`grid h-10 w-10 place-items-center rounded-full ${showQuick ? "bg-emerald-100" : "bg-white"}`} aria-label={dt("الردود الجاهزة")} title={dt("الردود الجاهزة")}>⚡</button>
                <button type="button" onClick={() => setShowAttach((v) => !v)} className={`grid h-10 w-10 shrink-0 place-items-center rounded-full md:hidden ${showAttach || attachment ? "bg-emerald-100" : "bg-white"}`} aria-expanded={showAttach} aria-label={dt("إرفاق")}>📎</button>
                <div className={`${showAttach || attachment || recording ? "block" : "hidden"} md:block`}>
                  <InboxAttachments attachment={attachment ?? undefined} onChange={setAttachment} disabled={sending} onError={(m: string) => setNotice(m)} onRecordingChange={setRecording} />
                </div>
                <textarea ref={draftBox} value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => {
                    // On a phone the keyboard's Enter is the only way to start a new line, so it never sends there; the send button does (owner, 2026-12-08).
                    if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing || window.matchMedia?.("(pointer: coarse)").matches) return;
                    e.preventDefault(); void send();
                  }}
                  rows={1} placeholder={dt("اكتب رسالة")} dir="auto" className="max-h-32 min-h-[40px] min-w-0 flex-1 resize-none overflow-y-auto rounded-lg bg-white px-3 py-2 text-base outline-none md:text-sm" data-draft />
                <button type="button" onClick={() => void send()} disabled={sending || recording || (!draft.trim() && !attachment)} className="grid h-10 w-10 place-items-center rounded-full bg-emerald-600 text-white disabled:opacity-40" aria-label={dt("إرسال")}>➤</button>
              </div></>)}
          </footer>
        </>)}
      </section>
    </div>
  );
}

import "server-only";

import { prisma } from "@/lib/prisma";
import type { CommunicationCampaign } from "@prisma/client";

export type CampaignSpeedMode = "SAFE" | "BALANCED" | "FAST" | "MAX";
export type CampaignPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";
export type CampaignSendControls = {
  paused: boolean;
  speedMode: CampaignSpeedMode;
  autoSpeed: boolean;
  priority: CampaignPriority;
  dailyCap: number;
  dailyCapEnabled: boolean;
  scheduledStopAt: string | null;
  resumeAt: string | null;
  quietHours: {
    enabled: boolean;
    start: string; // HH:mm
    end: string;   // HH:mm
    timezoneMode: "RECIPIENT" | "FIXED";
    timezone: string;
  };
};

const SPEEDS: Record<CampaignSpeedMode, { batchSize: number; concurrency: number; labelAr: string }> = {
  SAFE: { batchSize: 100, concurrency: 5, labelAr: "هادئ" },
  BALANCED: { batchSize: 250, concurrency: 10, labelAr: "متوازن" },
  FAST: { batchSize: 500, concurrency: 25, labelAr: "سريع" },
  MAX: { batchSize: 1000, concurrency: 40, labelAr: "أقصى سرعة آمنة" },
};

function hhmm(value: unknown, fallback: string): string {
  const text = String(value ?? "");
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(text) ? text : fallback;
}

function positiveInt(value: unknown, fallback: number, max = 1_000_000): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
}

export function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function campaignSendControls(campaign: Pick<CommunicationCampaign, "metadata">): CampaignSendControls {
  const metadata = (campaign.metadata as Record<string, unknown> | null) ?? {};
  const raw = (metadata.sendControls && typeof metadata.sendControls === "object"
    ? metadata.sendControls
    : {}) as Record<string, unknown>;
  const quiet = (raw.quietHours && typeof raw.quietHours === "object"
    ? raw.quietHours
    : {}) as Record<string, unknown>;
  const speed = String(raw.speedMode ?? "BALANCED").toUpperCase() as CampaignSpeedMode;
  const priority = String(raw.priority ?? "NORMAL").toUpperCase() as CampaignPriority;
  const isoOrNull = (value: unknown) => {
    if (typeof value !== "string" || !value.trim()) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  };
  const dailyCapEnabled = raw.dailyCapEnabled === true;
  const requestedCap = dailyCapEnabled ? positiveInt(raw.dailyCap, 0) : 0;

  return {
    paused: raw.paused === true,
    speedMode: speed in SPEEDS ? speed : "BALANCED",
    autoSpeed: raw.autoSpeed === true,
    priority: ["LOW", "NORMAL", "HIGH", "URGENT"].includes(priority) ? priority : "NORMAL",
    scheduledStopAt: isoOrNull(raw.scheduledStopAt),
    resumeAt: isoOrNull(raw.resumeAt),
    dailyCapEnabled,
    dailyCap: requestedCap,
    quietHours: {
      enabled: quiet.enabled === true,
      start: hhmm(quiet.start, "00:00"),
      end: hhmm(quiet.end, "08:00"),
      // Old campaigns had one fixed timezone. Preserve that behavior unless the new mode is explicit.
      timezoneMode: quiet.timezoneMode === "RECIPIENT" ? "RECIPIENT" : "FIXED",
      timezone:
        typeof quiet.timezone === "string" && quiet.timezone.trim() && isValidTimeZone(quiet.timezone.trim())
          ? quiet.timezone.trim()
          : "Europe/Istanbul",
    },
  };
}

export function speedSettings(mode: CampaignSpeedMode) {
  return SPEEDS[mode] ?? SPEEDS.BALANCED;
}

export function campaignPriorityRank(priority: CampaignPriority): number {
  return priority === "URGENT" ? 0 : priority === "HIGH" ? 1 : priority === "NORMAL" ? 2 : 3;
}

export function autoSpeedMode(input: {
  remainingRecipients: number;
  remainingDaily: number | null;
  scheduledStopAt: string | null;
  now?: Date;
}): CampaignSpeedMode {
  const now = input.now ?? new Date();
  const remaining = Math.max(0, Math.min(input.remainingRecipients, input.remainingDaily ?? input.remainingRecipients));
  if (remaining <= 250) return "SAFE";
  if (remaining <= 2_000) return "BALANCED";

  if (input.scheduledStopAt) {
    const stop = Date.parse(input.scheduledStopAt);
    if (Number.isFinite(stop) && stop > now.getTime()) {
      const hours = Math.max((stop - now.getTime()) / 3_600_000, 0.25);
      const neededPerHour = remaining / hours;
      if (neededPerHour <= 500) return "BALANCED";
      if (neededPerHour <= 2_500) return "FAST";
      return "MAX";
    }
  }
  return remaining <= 10_000 ? "FAST" : "MAX";
}

const GLOBAL_CONTROL_ID = "000000000000000000000001";
export const DEFAULT_WHATSAPP_MARKETING_COOLDOWN_DAYS = 0;
export const MIN_WHATSAPP_MARKETING_COOLDOWN_DAYS = 0;
export const MAX_WHATSAPP_MARKETING_COOLDOWN_DAYS = 365;

export type CampaignGlobalControls = {
  emergencyStop: boolean;
  whatsappMarketingCooldownDays: number;
};

export async function readCampaignGlobalControls():
  Promise<{ ok: true; controls: CampaignGlobalControls } | { ok: false }> {
  try {
    const row = await prisma.communicationGlobalControl.findUnique({
      where: { id: GLOBAL_CONTROL_ID },
      select: { emergencyStop: true, whatsappMarketingCooldownDays: true, whatsappMarketingCooldownConfigured: true },
    });
    const days = row?.whatsappMarketingCooldownConfigured === true
      ? row.whatsappMarketingCooldownDays ?? DEFAULT_WHATSAPP_MARKETING_COOLDOWN_DAYS
      : DEFAULT_WHATSAPP_MARKETING_COOLDOWN_DAYS;
    if (!Number.isInteger(days) || days < MIN_WHATSAPP_MARKETING_COOLDOWN_DAYS || days > MAX_WHATSAPP_MARKETING_COOLDOWN_DAYS) {
      return { ok: false };
    }
    return {
      ok: true,
      controls: {
        emergencyStop:
          String(process.env.COMMUNICATION_CAMPAIGN_EMERGENCY_STOP ?? "").toLowerCase() === "true" ||
          row?.emergencyStop === true,
        whatsappMarketingCooldownDays: days,
      },
    };
  } catch {
    return { ok: false };
  }
}

export async function setCampaignGlobalControls(
  patch: Partial<CampaignGlobalControls>,
  updatedBy?: string | null,
): Promise<CampaignGlobalControls | null> {
  if (patch.whatsappMarketingCooldownDays !== undefined &&
      (!Number.isInteger(patch.whatsappMarketingCooldownDays) ||
       patch.whatsappMarketingCooldownDays < MIN_WHATSAPP_MARKETING_COOLDOWN_DAYS ||
       patch.whatsappMarketingCooldownDays > MAX_WHATSAPP_MARKETING_COOLDOWN_DAYS)) return null;
  try {
    const row = await prisma.communicationGlobalControl.upsert({
      where: { id: GLOBAL_CONTROL_ID },
      create: {
        id: GLOBAL_CONTROL_ID,
        emergencyStop: patch.emergencyStop ?? false,
        whatsappMarketingCooldownDays: patch.whatsappMarketingCooldownDays ?? DEFAULT_WHATSAPP_MARKETING_COOLDOWN_DAYS,
        whatsappMarketingCooldownConfigured: patch.whatsappMarketingCooldownDays !== undefined,
        updatedBy: updatedBy ?? null,
      },
      update: {
        ...patch,
        ...(patch.whatsappMarketingCooldownDays !== undefined ? { whatsappMarketingCooldownConfigured: true } : {}),
        updatedBy: updatedBy ?? null,
      },
      select: { emergencyStop: true, whatsappMarketingCooldownDays: true, whatsappMarketingCooldownConfigured: true },
    });
    return {
      emergencyStop:
        String(process.env.COMMUNICATION_CAMPAIGN_EMERGENCY_STOP ?? "").toLowerCase() === "true" ||
        row.emergencyStop,
      whatsappMarketingCooldownDays: row.whatsappMarketingCooldownConfigured === true
        ? row.whatsappMarketingCooldownDays ?? DEFAULT_WHATSAPP_MARKETING_COOLDOWN_DAYS
        : DEFAULT_WHATSAPP_MARKETING_COOLDOWN_DAYS,
    };
  } catch {
    return null;
  }
}

export async function campaignEmergencyStopEnabled(): Promise<boolean> {
  if (String(process.env.COMMUNICATION_CAMPAIGN_EMERGENCY_STOP ?? "").toLowerCase() === "true") return true;
  const row = await prisma.communicationGlobalControl.findUnique({
    where: { id: GLOBAL_CONTROL_ID },
    select: { emergencyStop: true },
  }).catch(() => null);
  return row?.emergencyStop === true;
}

export async function setCampaignEmergencyStop(enabled: boolean, updatedBy?: string | null): Promise<boolean> {
  const row = await setCampaignGlobalControls({ emergencyStop: enabled }, updatedBy);
  return row?.emergencyStop === enabled;
}

export function insideScheduledStop(controls: CampaignSendControls, now = new Date()): boolean {
  if (!controls.scheduledStopAt) return false;
  const stop = Date.parse(controls.scheduledStopAt);
  if (!Number.isFinite(stop) || now.getTime() < stop) return false;
  if (!controls.resumeAt) return true;
  const resume = Date.parse(controls.resumeAt);
  return !Number.isFinite(resume) || now.getTime() < resume;
}

function localMinutes(date: Date, timeZone: string): number | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(date);
    const hour = Number(parts.find((part) => part.type === "hour")?.value);
    const minute = Number(parts.find((part) => part.type === "minute")?.value);
    return Number.isFinite(hour) && Number.isFinite(minute) ? hour * 60 + minute : null;
  } catch {
    return null;
  }
}

function parseMinutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}

export function insideQuietHours(controls: CampaignSendControls, now = new Date(), timeZoneOverride?: string): boolean {
  if (!controls.quietHours.enabled) return false;
  const timeZone = timeZoneOverride || controls.quietHours.timezone;
  const current = localMinutes(now, timeZone);
  if (current == null) return false;
  const start = parseMinutes(controls.quietHours.start);
  const end = parseMinutes(controls.quietHours.end);
  if (start === end) return true; // explicit 24h quiet window
  return start < end ? current >= start && current < end : current >= start || current < end;
}

export async function whatsappSentLast24Hours(): Promise<number> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return prisma.communicationDelivery.count({
    where: {
      channel: "WHATSAPP",
      // Count every provider-accepted send even if a later webhook changes its final status to
      // FAILED. The account tier is about messages handed to Meta, so excluding a later failure
      // would silently reopen capacity and could push us over the real 24-hour safety ceiling.
      sentAt: { gte: since },
    },
  }).catch(() => 0);
}

/**
 * The two DB-backed checks below (used only here, on the actual send-gating
 * path) deliberately do NOT swallow their own errors the way
 * `campaignEmergencyStopEnabled`/`whatsappSentLast24Hours` do for dashboard
 * display  those two exist so a transient read failure cannot silently
 * report "not stopped" / "0 sent so far" as if it were a real, checked
 * answer. A kill switch that fails open on a database hiccup is worse than
 * one that is occasionally too cautious.
 */
async function emergencyStopOrThrow(): Promise<boolean> {
  if (String(process.env.COMMUNICATION_CAMPAIGN_EMERGENCY_STOP ?? "").toLowerCase() === "true") return true;
  const row = await prisma.communicationGlobalControl.findUnique({
    where: { id: GLOBAL_CONTROL_ID },
    select: { emergencyStop: true },
  });
  return row?.emergencyStop === true;
}

async function whatsappSentLast24HoursOrThrow(): Promise<number> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  return prisma.communicationDelivery.count({
    where: { channel: "WHATSAPP", sentAt: { gte: since } },
  });
}

export async function evaluateCampaignSendControls(
  campaign: Pick<CommunicationCampaign, "channel" | "metadata">,
): Promise<{ ok: true; controls: CampaignSendControls; remainingDaily: number | null } | { ok: false; controls: CampaignSendControls; reason: "EMERGENCY_STOP" | "PAUSED" | "QUIET_HOURS" | "SCHEDULED_STOP" | "DAILY_CAP_REACHED"; remainingDaily: number | null }> {
  const controls = campaignSendControls(campaign);

  let emergencyStop: boolean;
  try {
    emergencyStop = await emergencyStopOrThrow();
  } catch (error) {
    console.error("evaluateCampaignSendControls: emergency-stop check failed  failing CLOSED, not open", error);
    return { ok: false, controls, reason: "EMERGENCY_STOP", remainingDaily: null };
  }
  if (emergencyStop) return { ok: false, controls, reason: "EMERGENCY_STOP", remainingDaily: null };

  if (controls.paused) return { ok: false, controls, reason: "PAUSED", remainingDaily: null };
  if (insideScheduledStop(controls)) return { ok: false, controls, reason: "SCHEDULED_STOP", remainingDaily: null };
  // Recipient-local quiet hours are evaluated inside the send walk for each donor.
  if (controls.quietHours.timezoneMode === "FIXED" && insideQuietHours(controls)) {
    return { ok: false, controls, reason: "QUIET_HOURS", remainingDaily: null };
  }

  if (campaign.channel === "WHATSAPP" && controls.dailyCap > 0) {
    let used: number;
    try {
      used = await whatsappSentLast24HoursOrThrow();
    } catch (error) {
      console.error("evaluateCampaignSendControls: WhatsApp daily-cap check failed  failing CLOSED, not uncapped", error);
      return { ok: false, controls, reason: "DAILY_CAP_REACHED", remainingDaily: 0 };
    }
    const remaining = Math.max(controls.dailyCap - used, 0);
    if (remaining <= 0) return { ok: false, controls, reason: "DAILY_CAP_REACHED", remainingDaily: 0 };
    return { ok: true, controls, remainingDaily: remaining };
  }
  return { ok: true, controls, remainingDaily: null };
}

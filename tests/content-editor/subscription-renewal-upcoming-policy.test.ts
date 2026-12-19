import test from "node:test";
import assert from "node:assert/strict";
import { dayWindow } from "../../lib/events/subscription-renewal-upcoming-policy";
import {
  DEFAULT_RENEWAL_COOLDOWN_DAYS,
  DEFAULT_RENEWAL_DAYS_BEFORE,
  defaultCooldownDaysFor,
  defaultLapseDaysFor,
  isScheduledEvent,
} from "../../lib/events/catalog";

test("dayWindow('exactly N days from now') is a midnight-to-midnight window that excludes the next day", () => {
  const now = new Date("2026-12-18T14:37:05.123Z");
  const { start, end } = dayWindow(now, 2);
  assert.equal(start.getDate(), 20);
  assert.equal(start.getHours(), 0);
  assert.equal(start.getMinutes(), 0);
  assert.equal(end.getTime() - start.getTime(), 24 * 60 * 60 * 1000);
  // A billing date landing one millisecond into day 21 falls outside this window  the next
  // day's run picks it up instead, never both.
  assert.ok(end.getTime() <= new Date("2026-12-21T00:00:00.000").getTime());
});

test("dayWindow(0) is today, not tomorrow", () => {
  const now = new Date("2026-12-18T00:00:00.001Z");
  const { start } = dayWindow(now, 0);
  assert.equal(start.getDate(), 18);
});

test("SUBSCRIPTION_RENEWAL_UPCOMING is recognized as scheduled, with its own (short) defaults distinct from DONATION_LAPSED's", () => {
  assert.equal(isScheduledEvent("SUBSCRIPTION_RENEWAL_UPCOMING"), true);
  assert.equal(isScheduledEvent("DONATION_PAID"), false);
  assert.equal(defaultLapseDaysFor("SUBSCRIPTION_RENEWAL_UPCOMING"), DEFAULT_RENEWAL_DAYS_BEFORE);
  assert.equal(defaultCooldownDaysFor("SUBSCRIPTION_RENEWAL_UPCOMING"), DEFAULT_RENEWAL_COOLDOWN_DAYS);
  // A reminder "before" a renewal should never default to the lapsed reminder's 30/90-day scale
  // that would mean reminding a donor a month before a charge that recurs more often than that.
  assert.ok(DEFAULT_RENEWAL_DAYS_BEFORE < 30);
  assert.ok(DEFAULT_RENEWAL_COOLDOWN_DAYS < 90);
});

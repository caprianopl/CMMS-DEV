import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  getMonthlyLogsConfirmationKey,
  getMonthlyLogsConfirmationStorageKey,
  shouldShowMonthlyLogReminder,
} = require("./logReminderUtils.js");

test("logowanie 1. dnia miesiąca przed potwierdzeniem → monit widoczny", () => {
  const date = new Date("2026-07-01T10:00:00Z");
  assert.equal(shouldShowMonthlyLogReminder(date, false), true);
});

test("brak logowania 1. dnia, logowanie później przed potwierdzeniem → monit nadal widoczny", () => {
  const date = new Date("2026-07-10T10:00:00Z");
  assert.equal(shouldShowMonthlyLogReminder(date, false), true);
});

test("po potwierdzeniu w danym miesiącu → monit niewidoczny", () => {
  const date = new Date("2026-07-10T10:00:00Z");
  assert.equal(shouldShowMonthlyLogReminder(date, true), false);
});

test("nowy miesiąc po wcześniejszym potwierdzeniu → nowy klucz miesięczny i monit znów widoczny", () => {
  const julyDate = new Date("2026-07-20T10:00:00Z");
  const augustDate = new Date("2026-08-02T10:00:00Z");

  const julyKey = getMonthlyLogsConfirmationKey(julyDate);
  const augustKey = getMonthlyLogsConfirmationKey(augustDate);

  assert.notEqual(julyKey, augustKey);
  assert.equal(shouldShowMonthlyLogReminder(augustDate, false), true);
});

test("klucz potwierdzenia jest rozdzielony per admin", () => {
  const date = new Date("2026-07-10T10:00:00Z");
  const adminAKey = getMonthlyLogsConfirmationStorageKey(
    date,
    "adminA@example.com",
  );
  const adminBKey = getMonthlyLogsConfirmationStorageKey(
    date,
    "adminB@example.com",
  );

  assert.notEqual(adminAKey, adminBKey);
  assert.match(adminAKey, /^logsConfirmed_2026-07_/);
});

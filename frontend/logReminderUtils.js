(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  root.logReminderUtils = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  function isValidDate(date) {
    return date instanceof Date && !Number.isNaN(date.getTime());
  }

  function getMonthlyLogsConfirmationKey(date) {
    if (!isValidDate(date)) return "";
    return `logsConfirmed_${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
  }

  function getMonthlyLogsConfirmationStorageKey(date, adminIdentifier) {
    const baseKey = getMonthlyLogsConfirmationKey(date);
    if (!baseKey) return "";
    const normalizedAdminIdentifier = String(adminIdentifier || "")
      .trim()
      .toLowerCase();
    if (!normalizedAdminIdentifier) return baseKey;
    return `${baseKey}_${normalizedAdminIdentifier}`;
  }

  function shouldShowMonthlyLogReminder(date, isConfirmedThisMonth) {
    if (!isValidDate(date)) return false;
    if (isConfirmedThisMonth) return false;
    return date.getDate() >= 1;
  }

  return {
    getMonthlyLogsConfirmationKey,
    getMonthlyLogsConfirmationStorageKey,
    shouldShowMonthlyLogReminder,
  };
});

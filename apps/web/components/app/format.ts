import type { MembershipRole } from "@get-mcp-ads/db/schema";

const DAY = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function formatDay(date: Date): string {
  return DAY.format(date);
}

const HOUR = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});

export function formatHour(date: Date): string {
  return HOUR.format(date);
}

export function formatDays(date: Date, now = new Date()): string {
  const days = Math.round((date.getTime() - now.getTime()) / 86_400_000);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return days > 0 ? `in ${days} days` : `${Math.abs(days)} days ago`;
}

export function roleInProse(role: MembershipRole): string {
  return role === "owner"
    ? "the owner"
    : role === "admin"
      ? "an administrator"
      : "a member";
}

export function formatMoney(minorUnits: number, currency: string): string {
  const code = currency.toUpperCase();

  let digits = 2;
  try {
    digits =
      new Intl.NumberFormat("en-US", { style: "currency", currency: code }).resolvedOptions()
        .maximumFractionDigits ?? 2;
  } catch {
  }

  const amount = minorUnits / 10 ** digits;
  const figure = Math.abs(amount).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  const sign = amount < 0 ? "-" : "";

  return code === "USD" ? `${sign}$${figure}` : `${sign}${figure} ${code}`;
}

export function formatBytes(n: number): string {
  return n >= 1e9
    ? `${Number((n / 1e9).toFixed(1))} GB`
    : n >= 1e6
      ? `${Number((n / 1e6).toFixed(1))} MB`
      : `${Math.round(n / 1000)} KB`;
}

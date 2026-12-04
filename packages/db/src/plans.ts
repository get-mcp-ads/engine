import type { Plan } from "./schema";

export type { Plan };

export type PlanLimits = {
  id: Plan;
  label: string;
  priceUsd: number | null;
  callsPerMonth: number | null;
  seats: number | null;
  adAccounts: number | null;
  writes: boolean;
  writeScope: string;
  extraAccountUsd: number | null;
  extraSeatUsd: number | null;
  trialDays: number;
  prioritySupport: boolean;
  creatives: boolean;
  memory: boolean;
  clientMemory: boolean;
  activeAlerts: number | null;
  maxAccounts: number | null;
};

export type PlanFeature = "creatives" | "memory" | "clientMemory";

const UNLIMITED: Omit<PlanLimits, "id" | "label"> = {
  priceUsd: null,
  callsPerMonth: null,
  seats: null,
  adAccounts: null,
  writes: true,
  writeScope: "Pause, resume, budgets, schedules, and paused campaign creation.",
  extraAccountUsd: null,
  extraSeatUsd: null,
  trialDays: 0,
  prioritySupport: false,
  creatives: true,
  memory: true,
  clientMemory: true,
  activeAlerts: null,
  maxAccounts: null,
};

export const SELF_HOSTED_PLAN: Plan = "enterprise";

export const PLANS: Record<Plan, PlanLimits> = {
  free: { id: "free", label: "Self-hosted", ...UNLIMITED },
  starter: { id: "starter", label: "Self-hosted", ...UNLIMITED },
  pro: { id: "pro", label: "Self-hosted", ...UNLIMITED },
  team: { id: "team", label: "Self-hosted", ...UNLIMITED },
  enterprise: { id: "enterprise", label: "Self-hosted", ...UNLIMITED },
};

export function planAllows(_plan: Plan, _feature: PlanFeature): boolean {
  return true;
}

export function firstPlanWith(_feature: PlanFeature): PlanLimits {
  return PLANS[SELF_HOSTED_PLAN];
}

export const PLAN_ORDER = [
  "free",
  "pro",
  "team",
  "enterprise",
] as const satisfies readonly Plan[];

export type OfferedPlan = (typeof PLAN_ORDER)[number];

export function planRank(plan: Plan): number {
  if (plan === "starter") return PLAN_ORDER.indexOf("pro");
  return PLAN_ORDER.indexOf(plan as OfferedPlan);
}

export function isDowngrade(_from: Plan, _to: Plan): boolean {
  return false;
}

export const ANNUAL_MONTHS_PAID = 12;

export type BillingCurrency = "usd" | "eur";
export type BillingCadence = "monthly" | "yearly";
export type SelfServePlan = "pro" | "team";
export const SELF_SERVE_PRICES = {
  pro: { usd: { monthly: 0, yearly: 0 }, eur: { monthly: 0, yearly: 0 } },
  team: { usd: { monthly: 0, yearly: 0 }, eur: { monthly: 0, yearly: 0 } },
} as const;
export const ACCOUNT_ADDON_PRICES = {
  usd: { monthly: 0, yearly: 0 }, eur: { monthly: 0, yearly: 0 },
} as const;
export function fixedPrice(_plan: Plan, _cadence: BillingCadence, _currency: BillingCurrency = "usd"): number | null {
  return 0;
}
export function annualPriceUsd(_plan: Plan): number | null {
  return null;
}
export function annualSavingUsd(_plan: Plan): number | null {
  return null;
}
export function accountAddonQuantity(_plan: Plan, connectedAccounts: number): number {
  if (!Number.isInteger(connectedAccounts) || connectedAccounts < 0) throw new Error("Invalid account count");
  return 0;
}
export function accountsAllowed(_plan: Plan, wanted: number): boolean {
  return Number.isInteger(wanted) && wanted >= 0;
}
export function normalizePlan(plan: string): Plan {
  if (plan === "agency") return "enterprise";
  if (plan in PLANS) return plan as Plan;
  throw new Error("Unknown plan");
}

export type Extras = { accounts: number; seats: number };

export const NO_EXTRAS: Extras = { accounts: 0, seats: 0 };

export function effectiveLimits(
  plan: Plan,
  _extras: Extras = NO_EXTRAS,
  _enterpriseSeatLimit?: number | null,
): PlanLimits {
  return PLANS[plan];
}

export type ExtraKind = "account" | "seat";

export function extraUnitUsd(_plan: Plan, _kind: ExtraKind): number | null {
  return null;
}

export function sellsExtras(_plan: Plan, _kind: ExtraKind): boolean {
  return false;
}

export function planAllowsWrites(_plan: Plan): boolean {
  return true;
}

export function planCallLimit(_plan: Plan): number | null {
  return null;
}

export function periodStart(createdAt: Date, now = new Date()): Date {
  const anchor = createdAt.getUTCDate();
  const start = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      Math.min(anchor, daysInMonth(now.getUTCFullYear(), now.getUTCMonth())),
    ),
  );
  if (start.getTime() > now.getTime()) {
    const month = now.getUTCMonth() - 1;
    const year = month < 0 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
    const normalised = (month + 12) % 12;
    return new Date(
      Date.UTC(
        year,
        normalised,
        Math.min(anchor, daysInMonth(year, normalised)),
      ),
    );
  }
  return start;
}

export function periodEnd(createdAt: Date, now = new Date()): Date {
  const start = periodStart(createdAt, now);
  const month = start.getUTCMonth() + 1;
  const year = month > 11 ? start.getUTCFullYear() + 1 : start.getUTCFullYear();
  const normalised = month % 12;
  const anchor = createdAt.getUTCDate();
  return new Date(
    Date.UTC(year, normalised, Math.min(anchor, daysInMonth(year, normalised))),
  );
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

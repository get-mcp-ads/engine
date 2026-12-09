import {
  alertMetricFormat,
  alertMetricLabel,
  alertSourceName,
  isKindResult,
  isMetricAlert,
  type AlertConfig,
  type AlertResult,
  type AnyAlertResult,
  type AuditFinding,
  type KindAlertConfig,
  type KindAlertResult,
  type MetricAlertConfig,
} from "./alerts";
import type { ChatMessage } from "./alert-channels";

export type AlertFact = { label: string; value: string; note?: string };
export type AlertItem = {
  key: string;
  title: string;
  level: string;
  detail: string;
  note?: string;
  noteValue?: string;
  href?: string;
  linkLabel?: string;
  fresh?: boolean;
};
export type KindPresentation = {
  meta: string;
  title: string;
  subject: string;
  context: string;
  preview: string;
  facts: AlertFact[];
  itemsLabel: string | null;
  items: AlertItem[];
  more: string | null;
  status: string;
  chat: { facts: AlertFact[]; lines: string[] };
};
export const ALERT_ITEMS_SHOWN = 10;
export const CHAT_ITEMS_SHOWN = 5;

export const ALERT_KIND_NAMES: Record<KindAlertConfig["kind"], string> = {
  naming: "Naming audit",
  destinations: "Destinations audit",
};

const number = (n: number) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 2 }).format(n);
function metricMoney(n: number, currency: string | null | undefined) {
  if (!currency || !/^[A-Z]{3}$/.test(currency)) return number(n);
  try {
    return new Intl.NumberFormat("en-GB", { style: "currency", currency, maximumFractionDigits: 2 }).format(n);
  } catch {
    return `${number(n)} ${currency}`;
  }
}
const LEVEL: Record<string, string> = { campaign: "Campaign", adset: "Ad set", ad: "Ad", asset_group: "Asset group", ad_group: "Ad group" };
const oneLine = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
const capitalise = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
export function alertDay(date: string) {
  const t = Date.parse(date);
  return Number.isFinite(t) ? DAY.format(t) : date;
}

export function alertLinkLabel(href: string) {
  let host = "";
  try {
    host = new URL(href).hostname;
  } catch {
    return "Open";
  }
  if (/(^|\.)facebook\.com$/.test(host)) return "Open in Ads Manager";
  if (/(^|\.)ads\.google\.com$/.test(host)) return "Open in Google Ads";
  if (/(^|\.)tiktok\.com$/.test(host)) return "Open in TikTok Ads Manager";
  return "Open";
}

export function findingItem(f: AuditFinding, fresh: boolean): AlertItem {
  const item: AlertItem = {
    key: f.key,
    title: oneLine(f.name) || f.id,
    level: LEVEL[f.level] ?? f.level,
    detail: oneLine(f.problem),
    ...(f.suggestion ? { note: "Suggested:", noteValue: oneLine(f.suggestion) } : {}),
    fresh,
  };
  return f.link ? { ...item, href: f.link, linkLabel: alertLinkLabel(f.link) } : item;
}

function moreLine(noun: [string, string], hidden: number, earlier: number) {
  if (hidden > 0 && earlier > 0) return `${hidden} more new ${plural(hidden, ...noun)} and ${earlier} reported earlier. Ask your assistant to open the alert to see all of them.`;
  if (hidden > 0) return `${hidden} more ${plural(hidden, ...noun)}. Ask your assistant to open the alert to see all of them.`;
  if (earlier > 0) return `${earlier} more ${plural(earlier, ...noun)} ${plural(earlier, "was", "were")} reported earlier and ${plural(earlier, "is", "are")} still open.`;
  return null;
}

const chatItem = (i: AlertItem) => `- ${i.title}: ${i.detail}`;
export const factLine = (f: AlertFact) => `${f.label}: ${f.value}${f.note ? ` ${f.note}` : ""}`;

export function kindPresentation(input: { kind: "triggered" | "resolved"; config: KindAlertConfig; result: KindAlertResult; workspaceName: string }): KindPresentation {
  const { config, result } = input;
  const resolved = input.kind === "resolved";
  const account = `${alertSourceName(config.source)} account ${config.account_id}`;
  const meta = `${alertSourceName(config.source)} - ${ALERT_KIND_NAMES[config.kind]}`;
  const context = `${oneLine(config.name)} - ${account} - ${input.workspaceName}`;
  const findings = result.findings ?? [];
  const total = Math.max(result.breach_count ?? findings.length, findings.length);
  const freshKeys = new Set(result.new_entity_keys ?? findings.map((f) => f.key));
  const fresh = findings.filter((f) => freshKeys.has(f.key));
  const listed = fresh.length ? fresh : findings;
  const newCount = fresh.length ? Math.max(freshKeys.size, fresh.length) : total;
  const earlier = Math.max(0, total - newCount);
  const items = resolved ? [] : listed.slice(0, ALERT_ITEMS_SHOWN).map((f) => findingItem(f, freshKeys.has(f.key)));
  const naming = config.kind === "naming";
  const noun: [string, string] = naming ? ["name", "names"] : ["issue", "issues"];
  const span = result.period ? ` from ${alertDay(result.period.since)} to ${alertDay(result.period.until)}` : "";
  const title = resolved
    ? naming ? "Every checked name follows the naming convention" : "No destination issue remains"
    : naming ? `${newCount} new ${plural(newCount, "name breaks", "names break")} the naming convention` : `${newCount} new destination ${plural(newCount, "issue", "issues")}`;
  const facts: AlertFact[] = resolved
    ? [{ label: naming ? "Names checked" : "Ads checked", value: String(result.checked ?? 0) }]
    : [{ label: naming ? "Names to fix" : "Ads with an issue", value: String(total), note: `of ${result.checked ?? 0} checked` }];
  const more = resolved ? null : moreLine(noun, newCount - items.length, earlier);
  const chatMore = resolved ? null : moreLine(noun, newCount - Math.min(items.length, CHAT_ITEMS_SHOWN), earlier);
  const firsts = [...facts.map(factLine), ...items.map((i) => `${i.title}: ${i.detail}`)].slice(0, 2);
  return {
    meta,
    title,
    subject: oneLine(`${resolved ? "Resolved" : "Alert"}: ${title} (${input.workspaceName})`).slice(0, 180),
    context,
    preview: (firsts.length ? firsts.join(". ") : context).slice(0, 200),
    facts,
    itemsLabel: !resolved && fresh.length && earlier > 0 ? "New since the last audit" : null,
    items,
    more,
    status: resolved
      ? `Nothing to fix in ${naming ? "what" : "the ads that"} delivered${span}. The audit keeps running ${config.cadence}.`
      : `${capitalise(config.cadence)} audit of ${naming ? "everything" : "ads"} that delivered${span}. Only new ${naming ? "findings" : "issues"} send an email; reported ones stay open until fixed.`,
    chat: { facts, lines: [...items.slice(0, CHAT_ITEMS_SHOWN).map(chatItem), ...(chatMore ? [chatMore] : [])] },
  };
}

export const alertDashboardUrl = (base?: string | null) => (base ? `${base.replace(/\/+$/, "")}/dashboard` : undefined);

export function alertChatMessage(input: { kind: "triggered" | "resolved"; config: AlertConfig; result: AnyAlertResult; ruleId: string; workspaceName: string; appUrl?: string | null }): ChatMessage {
  const url = alertDashboardUrl(input.appUrl);
  const label = "Open the dashboard";
  const footer = `Alert ID: ${input.ruleId}`;
  if (!isMetricAlert(input.config) && isKindResult(input.result)) {
    const p = kindPresentation({ kind: input.kind, config: input.config, result: input.result, workspaceName: input.workspaceName });
    return { title: p.title, context: p.context, facts: p.chat.facts.map((f) => ({ label: f.label, value: f.note ? `${f.value} ${f.note}` : f.value })), lines: [...p.chat.lines, footer], url, label };
  }
  const config = input.config as MetricAlertConfig;
  const result = input.result as AlertResult;
  const resolved = input.kind === "resolved";
  const metricLabel = config.metric === "roas" ? "ROAS" : alertMetricLabel(config.metric, config.source);
  const below = ["below", "decrease_percent"].includes(config.comparison);
  const format = alertMetricFormat(config.metric, config.source);
  const value = (n: number | null) =>
    n === null ? "Unavailable" : config.metric === "roas" ? `${number(n)}x` : format === "currency" ? metricMoney(n, result.current?.currency) : format === "percentage" || format === "percent" ? `${number(n)}%` : number(n);
  const cohort = Boolean(result.entities);
  const title = cohort
    ? resolved ? "No monitored entities remain in breach" : `${result.breach_count ?? 0} entities crossed your threshold`
    : resolved ? `${metricLabel} is back within your threshold` : `${metricLabel} is ${below ? "below" : "above"} your threshold`;
  const window = result.current?.window;
  const lines = [
    `${metricLabel}: ${value(result.value)}, threshold ${value(result.threshold)}${window ? `, ${window.since === window.until ? window.since : `${window.since} to ${window.until}`}` : ""}`,
    ...(cohort && !resolved
      ? (result.entities ?? []).filter((e) => e.state === "breach").slice(0, CHAT_ITEMS_SHOWN).map((e) => `- ${oneLine(e.name)}: ${value(e.value)}`)
      : []),
    footer,
  ];
  return { title, context: `${oneLine(config.name)} - ${alertSourceName(config.source)} account ${config.account_id} - ${input.workspaceName}`, lines, url, label };
}

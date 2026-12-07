import {
  alertAttribution,
  alertCatalogContext,
  alertDays,
  alertEntityId,
  alertLevel,
  alertMetricFormat,
  alertMetricLabel,
  alertSourceName,
  isKindResult,
  isMetricAlert,
  type AlertConfig,
  type AlertResult,
  type AnyAlertResult,
} from "@get-mcp-ads/data/alerts";
import { factLine, kindPresentation } from "@get-mcp-ads/data/alert-messages";
import { appUrl } from "./app-url";

export type AlertEmailInput = {
  kind: "triggered" | "resolved";
  config: AlertConfig;
  result: AnyAlertResult;
  ruleId: string;
  workspaceName: string;
};

const escape = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function alertFooter(config: AlertConfig, workspaceName: string) {
  return config.recipients?.length
    ? `You receive this email because you activated this alert in ${workspaceName}, or the person who activated it added you. To pause or change it, ask your assistant to manage the alert with the ID above. Your campaigns have not been modified.`
    : "You receive this email because you activated this alert. To pause or change it, ask your assistant to manage the alert with the ID above. Your campaigns have not been modified.";
}

const dashboardUrl = () => `${(process.env.APP_BASE_URL || appUrl()).replace(/\/+$/, "")}/dashboard`;

function page(input: { subject: string; title: string; context: string; rows: { label: string; value: string }[]; sections: string[]; url: string; small: string[] }) {
  const rows = input.rows
    .map(
      (f) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#555;vertical-align:top">${escape(f.label)}</td><td style="padding:6px 0;color:#111;font-weight:600;vertical-align:top">${escape(f.value)}</td></tr>`,
    )
    .join("");
  return `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(input.subject)}</title></head>
<body style="margin:0;padding:24px;background:#f6f6f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;border-radius:8px">
<tr><td style="padding:24px">
<h1 style="margin:0 0 4px;font-size:18px;line-height:1.3">${escape(input.title)}</h1>
<p style="margin:0 0 16px;color:#555">${escape(input.context)}</p>
${rows ? `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid #eee;border-bottom:1px solid #eee;margin:0 0 16px">${rows}</table>` : ""}
${input.sections.join("\n")}
<p style="margin:0 0 16px"><a href="${escape(input.url)}" style="color:#111;font-weight:600">Open the dashboard</a></p>
${input.small.map((line) => `<p style="margin:0 0 8px;color:#555;font-size:12px">${escape(line)}</p>`).join("\n")}
</td></tr>
</table>
</body>
</html>`;
}

function kindEmailContent(input: AlertEmailInput) {
  if (isMetricAlert(input.config) || !isKindResult(input.result)) throw new Error("Not a kind alert.");
  const p = kindPresentation({ kind: input.kind, config: input.config, result: input.result, workspaceName: input.workspaceName });
  const url = dashboardUrl();
  const footer = alertFooter(input.config, input.workspaceName);
  const details = `Alert "${input.config.name}" on ${alertSourceName(input.config.source)} account ${input.config.account_id}. Alert ID: ${input.ruleId}.`;
  const itemText = (i: (typeof p.items)[number]) => [
    i.title,
    `  ${i.level}: ${i.detail}`,
    ...(i.note ? [`  ${i.note}${i.noteValue ? ` ${i.noteValue}` : ""}`] : []),
    ...(i.href ? [`  ${i.linkLabel ?? "Open"}: ${i.href}`] : []),
  ];
  const text = [
    [p.title, p.context],
    p.facts.map(factLine),
    p.items.length ? [...(p.itemsLabel ? [p.itemsLabel] : []), ...p.items.flatMap(itemText)] : [],
    p.more ? [p.more] : [],
    [p.status],
    [`Dashboard: ${url}`],
    [details],
    [footer],
  ]
    .filter((block) => block.length)
    .map((block) => block.join("\n"))
    .join("\n\n");
  const items = p.items.length
    ? `${p.itemsLabel ? `<p style="margin:0 0 8px;font-weight:600">${escape(p.itemsLabel)}</p>` : ""}<ul style="margin:0 0 16px;padding-left:18px">${p.items
        .map(
          (i) =>
            `<li style="margin:0 0 8px"><strong>${escape(i.title)}</strong><br><span style="color:#555">${escape(i.level)}: ${escape(i.detail)}</span>${
              i.note ? `<br><span style="color:#555">${escape(i.note)}${i.noteValue ? ` ${escape(i.noteValue)}` : ""}</span>` : ""
            }${i.href ? `<br><a href="${escape(i.href)}" style="color:#111">${escape(i.linkLabel ?? "Open")}</a>` : ""}</li>`,
        )
        .join("")}</ul>`
    : "";
  const html = page({
    subject: p.subject,
    title: p.title,
    context: p.context,
    rows: p.facts.map((f) => ({ label: f.label, value: f.note ? `${f.value} ${f.note}` : f.value })),
    sections: [items, ...(p.more ? [`<p style="margin:0 0 16px;color:#555">${escape(p.more)}</p>`] : []), `<p style="margin:0 0 16px">${escape(p.status)}</p>`].filter(Boolean),
    url,
    small: [details, footer],
  });
  return { subject: p.subject, text, html };
}

export function alertEmailContent(input: AlertEmailInput) {
  if (!isMetricAlert(input.config)) return kindEmailContent(input);
  const { config, kind } = input;
  const result = input.result as AlertResult;
  const resolved = kind === "resolved";
  const label = config.metric === "roas" ? "ROAS" : alertMetricLabel(config.metric, config.source);
  const cohort = Boolean(result.entities);
  const below = ["below", "decrease_percent"].includes(config.comparison);
  const direction = below ? "below" : "above";
  const number = (n: number) => new Intl.NumberFormat("en-GB", { maximumFractionDigits: 6 }).format(n);
  const value = (n: number | null) => {
    if (n === null) return "Unavailable";
    if (config.metric === "roas") return `${number(n)}x`;
    const format = alertMetricFormat(config.metric, config.source);
    if (format === "percentage" || format === "percent") return `${number(n)}%`;
    if (format !== "currency") return number(n);
    try {
      return new Intl.NumberFormat("en-GB", { style: "currency", currency: result.current.currency }).format(n);
    } catch {
      return `${number(n)} ${result.current.currency ?? ""}`.trim();
    }
  };
  const period = (window: { since: string; until: string }) =>
    window.since === window.until ? window.since : `${window.since} to ${window.until}`;
  const title = cohort
    ? resolved
      ? "No monitored entities remain in breach"
      : `${result.breach_count ?? 0} entities crossed your threshold`
    : resolved
      ? `${label} is back within your threshold`
      : `${label} is ${direction} your threshold`;
  const subjectEntity = cohort
    ? `${result.entity_count ?? 0} ${alertLevel(config)} entities, ${config.name}`
    : result.current.entity_name || result.current.campaign_name || alertEntityId(config) || config.name;
  const subject = `${resolved ? "Resolved" : "Alert"}: ${label} ${resolved ? "back within threshold" : `${direction} threshold`} (${subjectEntity})`
    .replace(/[\r\n]+/g, " ")
    .slice(0, 180);
  const condition = `${below ? "Below" : "Above"} ${value(result.threshold)}${
    config.comparison.endsWith("_percent")
      ? `, more than ${number(config.threshold)}% ${below ? "lower" : "higher"} than the previous ${alertDays(config)} complete days`
      : ""
  }`;
  const catalog = alertCatalogContext(config);
  const facts: { label: string; value: string }[] = [
    ...(catalog ? [{ label: "Catalogue scope", value: catalog }] : []),
    { label: `${cohort ? "Example, observed" : "Observed"} ${config.metric === "roas" ? "ROAS" : label.toLowerCase()}`, value: value(result.value) },
    { label: "Alert condition", value: condition },
    ...(result.reference !== null && result.previous
      ? [{ label: "Previous period", value: `${value(result.reference)} (${period(result.previous.window)})` }]
      : []),
    { label: "Reporting period", value: `${period(result.current.window)} (${result.current.timezone})` },
  ];
  if (cohort) {
    facts.unshift(
      { label: "Monitored entities", value: String(result.entity_count ?? 0) },
      { label: "In breach", value: String(result.breach_count ?? 0) },
    );
    for (const entity of (result.entities ?? []).filter((e) => e.state === "breach").slice(0, 20))
      facts.push({ label: entity.name, value: `${value(entity.value)}, ${direction} ${value(entity.threshold)}` });
    if ((result.breach_count ?? 0) > 20)
      facts.push({ label: "More results", value: "Ask your assistant to open this alert to see every affected entity." });
    if (result.insufficient_count)
      facts.push({
        label: "Insufficient data",
        value: `${result.insufficient_count} entities. Existing incidents stay open until comparable data is available.`,
      });
  }
  const status = cohort
    ? resolved
      ? "No previously breached entity remains in breach within the monitored scope. Hourly monitoring continues."
      : "This email groups the current breaches. Another email is sent when a new entity breaches or all open incidents clear. Repeated breaches do not resend."
    : resolved
      ? "This check no longer meets the alert condition. Hourly monitoring continues."
      : "The alert condition was met. You will receive another email when the metric returns within its threshold.";
  const purchaseNote =
    config.source !== "meta_ads"
      ? alertAttribution(config.source)
      : ["purchases", "purchase_value", "cpa", "roas"].includes(config.metric)
        ? `Purchases: ${config.purchase_event === "omni_purchase" ? "all Meta-reported purchases" : "website pixel purchases"}. Meta account attribution settings, by impression date. Recent conversion data may change.`
        : null;
  const url = `${(process.env.APP_BASE_URL || appUrl()).replace(/\/+$/, "")}/dashboard`;
  const context = `${subjectEntity} in ${input.workspaceName}`;
  const details = `Alert "${config.name}" on ${alertSourceName(config.source)} account ${config.account_id}. Alert ID: ${input.ruleId}.`;
  const footer = alertFooter(config, input.workspaceName);
  const text = [
    title,
    context,
    "",
    ...facts.map((f) => `${f.label}: ${f.value}`),
    "",
    status,
    "",
    details,
    ...(purchaseNote ? [purchaseNote] : []),
    "",
    `Dashboard: ${url}`,
    "",
    footer,
  ].join("\n");
  const rows = facts
    .map(
      (f) =>
        `<tr><td style="padding:6px 12px 6px 0;color:#555;vertical-align:top">${escape(f.label)}</td><td style="padding:6px 0;color:#111;font-weight:600;vertical-align:top">${escape(f.value)}</td></tr>`,
    )
    .join("");
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(subject)}</title></head>
<body style="margin:0;padding:24px;background:#f6f6f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;font-size:14px;line-height:1.5;color:#111">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5e5e5;border-radius:8px">
<tr><td style="padding:24px">
<h1 style="margin:0 0 4px;font-size:18px;line-height:1.3">${escape(title)}</h1>
<p style="margin:0 0 16px;color:#555">${escape(context)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid #eee;border-bottom:1px solid #eee;margin:0 0 16px">${rows}</table>
<p style="margin:0 0 16px">${escape(status)}</p>
<p style="margin:0 0 16px"><a href="${escape(url)}" style="color:#111;font-weight:600">Open the dashboard</a></p>
<p style="margin:0 0 8px;color:#555;font-size:12px">${escape(details)}</p>
${purchaseNote ? `<p style="margin:0 0 8px;color:#555;font-size:12px">${escape(purchaseNote)}</p>` : ""}
<p style="margin:0;color:#555;font-size:12px">${escape(footer)}</p>
</td></tr>
</table>
</body>
</html>`;
  return { subject, text, html };
}

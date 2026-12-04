import { unzipSync } from "fflate";
import { BingClient, type BingConfig, type BingRow } from "./client";
export const BING_ALERT_TIMEZONES: Record<string, string> = {
  PacificTimeUSCanadaTijuana: "America/Los_Angeles",
  BrusselsCopenhagenMadridParis: "Europe/Paris",
  AmsterdamBerlinBernRomeStockholmVienna: "Europe/Berlin",
  GreenwichMeanTimeDublinEdinburghLisbonLondon: "Europe/London",
  EasternTimeUSCanada: "America/New_York", CentralTimeUSCanada: "America/Chicago",
  MountainTimeUSCanada: "America/Denver", Arizona: "America/Phoenix",
  Hawaii: "Pacific/Honolulu", Alaska: "America/Anchorage",
  OsakaSapporoTokyo: "Asia/Tokyo", KualaLumpurSingapore: "Asia/Singapore",
  ChennaiKolkataMumbaiNewDelhi: "Asia/Kolkata", CanberraMelbourneSydney: "Australia/Sydney",
  Brisbane: "Australia/Brisbane", Perth: "Australia/Perth", AucklandWellington: "Pacific/Auckland",
};
const MAX = 10_000_000;
function decodeReport(bytes: Uint8Array) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" : bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  return new TextDecoder(encoding, { fatal: true, ignoreBOM: false }).decode(bytes).replace(/^\uFEFF/, "");
}
export async function readBingReport(url: string) {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password || target.port || !(target.hostname.endsWith(".bingads.microsoft.com") || target.hostname.endsWith(".blob.core.windows.net"))) throw new Error("Microsoft Advertising returned an untrusted report host.");
  const response = await fetch(target, { redirect: "manual", signal: AbortSignal.timeout(30000) });
  if (!response.ok || Number(response.headers.get("content-length")) > MAX) throw new Error("Microsoft Advertising report download failed or exceeded 10 MB.");
  if (!response.body) throw new Error("Microsoft Advertising report body missing.");
  const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let total = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; total += value.length; if (total > MAX) throw new Error("Microsoft Advertising report exceeds 10 MB; narrow the date range."); chunks.push(value); } } finally { await reader.cancel(); }
  const bytes = new Uint8Array(total); let offset = 0; for (const c of chunks) { bytes.set(c, offset); offset += c.length; }
  let text: string;
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    let size = 0, count = 0;
    const files = unzipSync(bytes, { filter: file => { size += file.originalSize; count++; if (size > MAX || count > 5) throw new Error("Microsoft Advertising expanded report exceeds safety limits."); return /\.csv$/i.test(file.name); } });
    const csv = Object.values(files); if (csv.length !== 1) throw new Error("Microsoft Advertising report did not contain exactly one CSV."); text = decodeReport(csv[0]!);
  } else text = decodeReport(bytes);
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (c === "," && !quoted) { row.push(field); field = ""; }
    else if (c === "\n" && !quoted) { row.push(field.replace(/\r$/, "")); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (quoted) throw new Error("Microsoft Advertising report CSV is incomplete.");
  if (field || row.length) { row.push(field.replace(/\r$/, "")); rows.push(row); }
  const header = rows.findIndex(r => r.some(c => c === "AccountId" || c === "Account ID" || c === "AccountNumber" || c === "Account Number"));
  if (header < 0) throw new Error("Microsoft Advertising report header missing.");
  const columns = rows[header]!;
  if (new Set(columns).size !== columns.length) throw new Error("Microsoft Advertising report contains duplicate columns.");
  const records = rows.slice(header + 1).filter(r => r.some(Boolean));
  if (records.some(r => r.length !== columns.length)) throw new Error("Microsoft Advertising report contains an incomplete row.");
  const limited = records.slice(0, 2000);
  return { columns, rows: limited.map(r => Object.fromEntries(columns.map((c, i) => [c, r[i]]))), rowCount: records.length, truncated: records.length > 2000, monetaryValues: "Microsoft report currency units; inspect account currency", environmentNote: "Sandbox rows are test data, not evidence of live spend or attribution." };
}
export async function pollBingReport(api: BingClient, reportId: string, scope: { accountId: string; customerId: string }) {
  const r = (await api.request("pollgeneratereport", { ReportRequestId: reportId }, scope)).ReportRequestStatus as BingRow;
  if (!r || !["Success", "Pending", "Error"].includes(String(r.Status))) throw new Error("Microsoft Advertising report returned an invalid status.");
  if (r.Status !== "Success") return { status: r.Status, rows: null };
  if (!r.ReportDownloadUrl) return { status: "Success", rows: [], rowCount: 0, noData: true, note: "Provider returned no report file for this period." };
  if (typeof r.ReportDownloadUrl !== "string") throw new Error("Microsoft Advertising report URL is invalid.");
  return { status: "Success", ...(await readBingReport(r.ReportDownloadUrl)) };
}
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unb64 = (s: string) => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), c => c.charCodeAt(0));
async function signingKey(key: string) { if (key.length < 32) throw new Error("Microsoft Advertising report signing key missing."); return crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]); }
export async function reportReceipt(key: string, config: Pick<BingConfig, "environment" | "identityProvider">, accountId: string, reportId: string) {
  const payload = b64(new TextEncoder().encode(JSON.stringify({ environment: config.environment, identityProvider: config.identityProvider, accountId, reportId, expires: Date.now() + 3600000 })));
  return `${payload}.${b64(new Uint8Array(await crypto.subtle.sign("HMAC", await signingKey(key), new TextEncoder().encode(payload))))}`;
}
export async function verifyReportReceipt(receipt: string, key: string, config: Pick<BingConfig, "environment" | "identityProvider">, accountId: string) {
  const [payload, signature, extra] = receipt.split(".");
  if (!payload || !signature || extra || !await crypto.subtle.verify("HMAC", await signingKey(key), unb64(signature), new TextEncoder().encode(payload))) throw new Error("Microsoft Advertising report receipt is invalid.");
  const p = JSON.parse(new TextDecoder().decode(unb64(payload)));
  if (p.accountId !== accountId || p.environment !== config.environment || p.identityProvider !== config.identityProvider || typeof p.expires !== "number" || p.expires < Date.now() || typeof p.reportId !== "string" || !p.reportId) throw new Error("Microsoft Advertising report receipt scope mismatch or expiry.");
  return p.reportId as string;
}

import { DataError, type ReportQuery } from "@get-mcp-ads/data";
import { reportField } from "@get-mcp-ads/data/catalog";

type Row = Record<string, any>;
type Block = { type: string; text?: string };

export function sanitizeProviderMessage(
  raw: unknown,
  max = 300,
): string | undefined {
  if (typeof raw !== "string") return undefined;
  let text = raw
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return undefined;
  text = text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, (url) => {
      try {
        const u = new URL(url);
        return `${u.protocol}//${u.host}${u.pathname}${u.search || u.hash ? "?[redacted]" : ""}`;
      } catch {
        return "[url]";
      }
    })
    .replace(/\b(Bearer|Basic|OAuth)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [redacted]")
    .replace(
      /\b(access_?token|refresh_?token|id_?token|client_?secret|api_?key|apikey|developer_?token|password|passwd|secret|signature|sig|token|authorization)(\s*["']?\s*[:=]\s*["']?)([^\s"'&,;]+)/gi,
      "$1$2[redacted]",
    )
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)?/g, "[redacted]")
    .replace(/\bgma_(?:live|test)_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(
      /(?<![\w/+=-])(?=[A-Za-z0-9_+/=-]*[A-Za-z])(?=[A-Za-z0-9_+/=-]*\d)[A-Za-z0-9_+/=-]{32,}(?![\w/+=-])/g,
      "[redacted]",
    );
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text;
}

const TRANSIENT_GRPC = new Set([
  "UNAVAILABLE",
  "INTERNAL",
  "DEADLINE_EXCEEDED",
  "ABORTED",
  "UNKNOWN",
  "TIMEOUT",
]);
const REJECTED_GRPC = new Set([
  "INVALID_ARGUMENT",
  "PERMISSION_DENIED",
  "UNAUTHENTICATED",
  "NOT_FOUND",
  "FAILED_PRECONDITION",
  "OUT_OF_RANGE",
  "UNIMPLEMENTED",
]);
const TRANSIENT_TEXT =
  /timed? ?out|timeout|temporar|unavailable|try again|retry later|internal (server )?error|service error|backend error|ECONNRESET|socket hang up|network error|\b50[234]\b|deadline exceeded/i;
const REJECTED_TEXT =
  /invalid|unrecognized|unrecognised|unknown (field|metric|dimension|column|parameter)|not (a )?valid|unsupported|not supported|cannot be (selected|used|combined|requested)|can ?not be (selected|used|combined|requested)|incompatible|prohibited|not allowed|permission|not authori[sz]ed|unauthori[sz]ed|forbidden|access denied|does not have access|no access|bad request|validation|malformed|required (field|parameter)|is required|missing (required )?(field|parameter)|deprecated|does not exist|not found/i;

type Kind = "rate_limited" | "transient" | "rejected" | "unknown";

function httpStatus(payload: Row, message: string | undefined): number | undefined {
  const candidates = [
    payload.httpStatus,
    payload.statusCode,
    payload.status,
    payload.error?.status,
    payload.error?.httpStatus,
    payload.error?.statusCode,
    payload.code,
  ];
  for (const value of candidates)
    if (typeof value === "number" && value >= 400 && value <= 599) return value;
  const named = message?.match(/\b(?:HTTP|status|API)\s*:?\s*([45]\d\d)\b/i);
  return named ? Number(named[1]) : undefined;
}

function classify(payload: Row, message: string | undefined): Kind {
  const refusal = payload.error && typeof payload.error === "object" ? payload.error : payload;
  const gatewayCode = typeof refusal.code === "string" ? refusal.code : undefined;
  if (
    gatewayCode === "RATE_LIMITED" ||
    payload.isRateLimit === true ||
    payload.status === "RESOURCE_EXHAUSTED" ||
    payload.error?.status === "RESOURCE_EXHAUSTED"
  )
    return "rate_limited";
  const status = httpStatus(payload, message);
  if (status === 429) return "rate_limited";
  if (status !== undefined && (status >= 500 || status === 408)) return "transient";
  if (status !== undefined) return "rejected";
  if (payload.isAuth === true || payload.isPermission === true) return "rejected";
  const grpc = [payload.status, payload.error?.status].find(
    (v): v is string => typeof v === "string",
  );
  if (grpc && TRANSIENT_GRPC.has(grpc)) return "transient";
  if (grpc && REJECTED_GRPC.has(grpc)) return "rejected";
  if (gatewayCode && gatewayCode !== "PLATFORM_ERROR") {
    if (gatewayCode === "DATABASE_UNAVAILABLE") return "transient";
    if (refusal.recoverable === false) return "rejected";
  }
  if (message && TRANSIENT_TEXT.test(message)) return "transient";
  if (message && REJECTED_TEXT.test(message)) return "rejected";
  return "unknown";
}

function rawMessage(payload: Row, blocks: Block[]): string | undefined {
  const candidates = [
    payload.error,
    payload.error?.message,
    payload.error?.error_user_msg,
    payload.message,
    payload.error_message,
    payload.details?.[0]?.message,
  ];
  for (const value of candidates)
    if (typeof value === "string" && value.trim()) return value;
  for (const block of blocks) {
    if (block.type !== "text" || !block.text) continue;
    try {
      JSON.parse(block.text);
    } catch {
      return block.text;
    }
  }
  return undefined;
}

export function fieldsNamed(
  query: Pick<ReportQuery, "source" | "dimensions" | "metrics">,
  message: string | undefined,
): string[] {
  if (!message) return [];
  const mentioned = (name: string) => {
    if (name.length < 2) return false;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const plain = /^[a-z]+$/.test(name);
    return new RegExp(
      plain
        ? `(['"\`]${escaped}['"\`]|\\.${escaped}($|[^\\w]))`
        : `(^|[^\\w])${escaped}($|[^\\w])`,
    ).test(message);
  };
  const found: string[] = [];
  for (const [kind, keys] of [
    ["dimensions", query.dimensions],
    ["metrics", query.metrics],
  ] as const)
    for (const key of keys) {
      const { key: native, definition } = reportField(query.source, key, kind);
      const api = definition?.apiField;
      const names = [key, native, api, api?.replace(/^(metrics|segments)\./, "")].filter(
        (v): v is string => Boolean(v),
      );
      if (names.some(mentioned) && !found.includes(key)) found.push(key);
    }
  return found;
}

export function sourceReportError(
  query: Pick<ReportQuery, "source" | "dimensions" | "metrics">,
  payload: Row,
  blocks: Block[],
  retryAfter?: number,
): DataError {
  const raw = rawMessage(payload, blocks);
  const kind = classify(payload, raw);
  const provider_message = sanitizeProviderMessage(raw);
  const fields = fieldsNamed(query, raw);
  const details = {
    ...(provider_message ? { provider_message } : {}),
    ...(fields.length ? { fields } : {}),
  };
  const withDetails = Object.keys(details).length ? details : undefined;
  if (kind === "rate_limited")
    return new DataError(
      "SOURCE_RATE_LIMITED",
      "The source's shared request allowance is temporarily exhausted.",
      429,
      retryAfter,
      withDetails,
    );
  if (kind === "rejected")
    return new DataError(
      "SOURCE_REPORT_FAILED",
      "The source rejected this report. Retrying will not change it: check the provider message, the requested fields and the connection's permissions.",
      422,
      undefined,
      withDetails,
    );
  return new DataError(
    "SOURCE_REPORT_FAILED",
    "The source could not complete this report. Check its connection and requested fields.",
    502,
    undefined,
    withDetails,
  );
}

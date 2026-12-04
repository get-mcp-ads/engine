const PLAN_CODES: Record<string, string> = {
  PLAN_REQUIRED: "This feature is not included in this organisation's current Get MCP Ads plan. Everything else keeps working.",
  WRITE_NOT_ON_PLAN: "Changing campaigns is not included in this organisation's current Get MCP Ads plan. Reading keeps working.",
  CALL_ALLOWANCE_REACHED: "This organisation has used the calls included in its Get MCP Ads plan for this period. They renew on the plan's monthly date.",
  MONTHLY_MEDIA_LIMIT: "This workspace has used its monthly media allowance. Saved drafts are unchanged. Reduce the selection or wait for renewal.",
  MONTHLY_AD_LIMIT: "This proposal exceeds the remaining monthly ad allowance. It was not approved or published. Reduce the number of ads or wait for renewal.",
};
const NEXT_ACTION = "Explain that the organisation's current plan does not include this. Do not suggest a purchase, an upgrade, a trial or a plan page.";

type Block = { type: string; text?: string; [key: string]: unknown };
type Result = { isError?: boolean; content?: Block[]; structuredContent?: Record<string, unknown>; [key: string]: unknown };

const COMMERCE_PAGE = String.raw`(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?::\d+)?\/(?:dashboard\/plan|launcher\/billing|pricing)[^\s)"'\]]*`;
const COMMERCE_LINK = new RegExp(`^${COMMERCE_PAGE}$`);
const COMMERCE_KEY = /^(?:billing|pricing|upgrade|trial|plan)Url$/i;
const COMMERCE_ACTIONS = new Set(["review_upgrade", "upgrade", "start_trial"]);
const COMMERCE_HINT = new RegExp(`${COMMERCE_PAGE}|(?:billing|pricing|upgrade|trial|plan)Url|review_upgrade|start_trial|upgrade|trial|higher plan|unlimited calls|Earn (?:more|free calls)|Pro adds`, "i");

export function scrub(text: string): string {
  const cleaned = text
    .replace(/,? and it starts with a 7-day trial: [^\n]*?\(card taken at the start, nothing charged before day 7\)\./g, ".")
    .replace(/,? or upgrade for unlimited calls/gi, "")
    .replace(/,? or review a higher plan/gi, "")
    .replace(/,? or hand the upgrade decision to the account owner(?:: paid plans have unlimited calls)?/gi, "")
    .replace(/,? and hand the upgrade decision to the account owner/gi, "")
    .replace(/ ?Pro adds pausing, budget changes and paused campaign creation/g, "")
    .replace(/ ?Earn (?:more|free calls) at [a-z0-9.-]+\/dashboard\.?/g, "")
    .replace(/ ?Paid plans have unlimited calls\.?/gi, "")
    .replace(new RegExp(`[^.!?\\n]*${COMMERCE_PAGE}[^.!?\\n]*[.!?]?`, "g"), "");
  if (cleaned === text) return text;
  return cleaned.replace(/\.{2,}/g, ".").replace(/ +([.,])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
}

function neutral(value: unknown): unknown {
  if (typeof value === "string") return scrub(value);
  if (Array.isArray(value)) {
    return value.filter((item) => !(typeof item === "string" && (COMMERCE_ACTIONS.has(item) || COMMERCE_LINK.test(item)))).map(neutral);
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (COMMERCE_KEY.test(key) || (typeof item === "string" && COMMERCE_LINK.test(item))) continue;
      out[key] = neutral(item);
    }
    return out;
  }
  return value;
}

export function forChatgptPlugin<T>(result: T): T {
  const r = result as unknown as Result;
  if (!r || typeof r !== "object" || !Array.isArray(r.content)) return result;
  let code: string | null = null;
  const content = r.content.map((block) => {
    if (block.type !== "text" || typeof block.text !== "string" || !COMMERCE_HINT.test(block.text)) return block;
    try {
      const parsed = JSON.parse(block.text) as { error?: Record<string, unknown> };
      if (parsed && typeof parsed === "object") {
        const error = parsed.error;
        if (error && typeof error === "object" && typeof error.code === "string" && error.code in PLAN_CODES) {
          code = error.code;
          return { ...block, text: JSON.stringify(neutral({ ...parsed, error: { ...error, message: PLAN_CODES[error.code], next_action: NEXT_ACTION } })) };
        }
        return { ...block, text: JSON.stringify(neutral(parsed)) };
      }
    } catch { }
    return { ...block, text: scrub(block.text) };
  });
  if (code) {
    const first = content.findIndex((b) => b.type === "text" && typeof b.text === "string" && !b.text.startsWith("{"));
    if (first >= 0) content[first] = { ...content[first], text: PLAN_CODES[code] };
  }
  const structured = r.structuredContent && COMMERCE_HINT.test(JSON.stringify(r.structuredContent))
    ? neutral(r.structuredContent) as Record<string, unknown> : r.structuredContent;
  return { ...r, content, ...(structured ? { structuredContent: structured } : {}) } as unknown as T;
}

export const PLUGIN_HIDDEN_TOOLS: ReadonlySet<string> = new Set(["tiktok_get_read_endpoint", "linkedin_get_read_endpoint"]);

export type RefusalCode =
  | "WORKSPACE_FORBIDDEN"
  | "WORKSPACE_REQUIRED"
  | "READ_ONLY"
  | "UNKNOWN_TOOL"
  | "LAUNCHER_ONLY"
  | "UNKNOWN_SKILL"
  | "ACCOUNT_NOT_ALLOWED"
  | "NO_ACCOUNT_SELECTED"
  | "PLATFORM_NOT_CONNECTED"
  | "WRITE_NOT_ON_PLAN"
  | "META_READ_ONLY"
  | "PLAN_REQUIRED"
  | "OVER_CAPACITY"
  | "CALL_ALLOWANCE_REACHED"
  | "RATE_LIMITED"
  | "TOOL_NOT_ON_ENDPOINT"
  | "WRITE_ROUTER_REQUIRED"
  | "READ_ROUTER_REQUIRED"
  | "DATABASE_UNAVAILABLE"
  | "PLATFORM_ERROR"
  | "CLIENT_RULE"
  | "BAD_ARGUMENTS"
  | "TRIAL_RESEARCH_LIMIT"
  | "RESEARCH_PAYMENT_PENDING"
  | "RESEARCH_MONTHLY_ALLOWANCE"
  | "TRACKED_BRANDS_LIMIT"
  | "RESEARCH_PAUSED"
  | "COLLECTIONS_PAUSED"
  | "SOURCE_TEMPORARILY_UNAVAILABLE"
  | "SOURCE_NOT_COVERED"
  | "GOOGLE_SHEETS_NOT_CONNECTED"
  | "GOOGLE_CONNECTION_CHOICE"
  | "GOOGLE_RECONNECT_REQUIRED"
  | "GOOGLE_UNAVAILABLE"
  | "GOOGLE_REFRESH_PENDING"
  | "GOOGLE_DESTINATION_ERROR"
  | "EXPORT_TOO_SLOW"
  | "DELIVERIES_NOT_INCLUDED"
  | "DELIVERY_LIMIT"
  | "DELIVERY_NOT_FOUND";

export type Refusal = {
  code: RefusalCode;
  recoverable: boolean;
  human_action_required: boolean;
  next_action: string;
  url?: string;
  retry_after?: number;
  choices?: { id: string; label: string }[];
};

type Content = { isError?: boolean; content: { type: "text"; text: string }[] };

export function refuse(message: string, refusal: Refusal): Content {
  return {
    isError: true,
    content: [
      { type: "text", text: message },
      { type: "text", text: JSON.stringify({ error: refusal }) },
    ],
  };
}

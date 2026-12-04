import { createHash } from "node:crypto";

const SCRIPT = "try{window.close()}catch(e){}";
const STYLE =
  "body{margin:0;font:17px/1.5 system-ui,-apple-system,sans-serif;color:#18181b;background:#fff}" +
  "main{max-width:30rem;margin:0 auto;padding:48px 24px}p{margin:0}" +
  "@media (prefers-color-scheme:dark){body{background:#09090b;color:#fafafa}}";
const hash = (text: string) => createHash("sha256").update(text).digest("base64");
const SCRIPT_HASH = hash(SCRIPT);
const STYLE_HASH = hash(STYLE);

export const DONE_LINES = {
  connected: "Connected. You can close this tab.",
  declined: "Not connected: access was declined. You can close this tab.",
  failed: "Not connected. Close this tab and try again.",
  neutral: "You can close this tab.",
} as const;

export function doneOutcome(connection: string | null): { line: string; close: boolean } {
  if (connection === "ok") return { line: DONE_LINES.connected, close: true };
  if (connection === "declined") return { line: DONE_LINES.declined, close: false };
  if (connection === "failed") return { line: DONE_LINES.failed, close: false };
  return { line: DONE_LINES.neutral, close: false };
}

export function donePage(connection: string | null): Response {
  const { line, close } = doneOutcome(connection);
  const html =
    '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta name="color-scheme" content="light dark"><meta name="robots" content="noindex">' +
    `<title>${close ? "Connected" : "Not connected"}</title><style>${STYLE}</style></head>` +
    `<body><main><p role="status">${line}</p></main>` +
    (close ? `<script>${SCRIPT}</script>` : "") +
    "</body></html>";
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": `default-src 'none'; script-src 'sha256-${SCRIPT_HASH}'; style-src 'sha256-${STYLE_HASH}'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    },
  });
}

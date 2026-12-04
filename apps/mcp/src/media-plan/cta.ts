const LABELS: Record<string, string[]> = {
  LEARN_MORE: ["learn more", "more info", "more information", "find out more", "discover"],
  SIGN_UP: ["sign up", "register", "create an account", "join now"],
  SHOP_NOW: ["shop now", "shop", "buy", "visit the shop"],
  BUY_NOW: ["buy now"],
  ORDER_NOW: ["order now", "order"],
  DOWNLOAD: ["download"],
  INSTALL_MOBILE_APP: ["install", "install now", "install the app"],
  CONTACT_US: ["contact", "contact us"],
  BOOK_NOW: ["book now", "book", "make an appointment"],
  GET_QUOTE: ["get quote", "get a quote", "request a quote", "free quote"],
  GET_OFFER: ["get offer", "get the offer", "see the offer", "claim offer"],
  APPLY_NOW: ["apply now", "apply"],
  SUBSCRIBE: ["subscribe"],
  WATCH_MORE: ["watch more", "watch now", "watch", "watch the video"],
  SEE_MORE: ["see more", "view more"],
  GET_STARTED: ["get started", "start now", "try it", "try for free", "free trial"],
  DONATE_NOW: ["donate", "donate now"],
  LISTEN_NOW: ["listen now", "listen"],
  CALL_NOW: ["call now", "call us"],
  GET_DIRECTIONS: ["get directions", "directions"],
  PLAY_GAME: ["play now", "play game"],
};
const BY_LABEL = new Map(Object.entries(LABELS).flatMap(([code, labels]) => labels.map(l => [l, code] as const)));
const words = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\+/g, " + ").replace(/[^a-z0-9+]+/g, " ").replace(/\s+/g, " ").trim();

export function canonicalCta(raw: string): string {
  const text = raw.trim();
  if (/^[A-Z][A-Z0-9_]*$/.test(text)) return text;
  const w = words(text);
  const known = BY_LABEL.get(w) ?? BY_LABEL.get(w.replace(/ now$/, ""));
  if (known) return known;
  const code = w.toUpperCase().replace(/ /g, "_");
  return Object.hasOwn(LABELS, code) ? code : text;
}

export const META_CTAS = new Set(["OPEN_LINK", "LIKE_PAGE", "SHOP_NOW", "PLAY_GAME", "INSTALL_APP", "USE_APP", "CALL", "CALL_ME", "INSTALL_MOBILE_APP", "USE_MOBILE_APP", "MOBILE_DOWNLOAD", "BOOK_TRAVEL", "LISTEN_MUSIC", "WATCH_VIDEO", "LEARN_MORE", "SIGN_UP", "DOWNLOAD", "WATCH_MORE", "NO_BUTTON", "CALL_NOW", "APPLY_NOW", "CONTACT", "BUY_NOW", "GET_OFFER", "BUY_TICKETS", "UPDATE_APP", "GET_DIRECTIONS", "BUY", "MESSAGE_PAGE", "DONATE", "SUBSCRIBE", "DONATE_NOW", "GET_QUOTE", "CONTACT_US", "ORDER_NOW", "START_ORDER", "ADD_TO_CART", "INQUIRE_NOW", "REQUEST_TIME", "GET_SHOWTIMES", "LISTEN_NOW", "TRY_IT", "SEE_DETAILS", "SEE_MORE", "SEE_MENU", "BOOK_NOW", "WHATSAPP_MESSAGE", "INTERESTED", "GO_LIVE", "GET_STARTED", "GET_PROMOTIONS", "REFER_FRIENDS", "SHARE", "SEND_UPDATES"]);
const TIKTOK_CTAS = new Set(["LEARN_MORE", "DOWNLOAD_NOW", "SHOP_NOW", "SIGN_UP", "CONTACT_US", "APPLY_NOW", "BOOK_NOW", "PLAY_GAME", "WATCH_NOW", "READ_MORE", "VIEW_NOW", "GET_QUOTE", "ORDER_NOW", "INSTALL_NOW", "GET_SHOWTIMES", "LISTEN_NOW", "INTERESTED", "SUBSCRIBE", "GET_TICKETS_NOW", "EXPERIENCE_NOW", "PREORDER_NOW", "VISIT_STORE", "CALL_NOW", "VIEW_PROFILE"]);
const TIKTOK_ALIASES: Record<string, string> = { DOWNLOAD: "DOWNLOAD_NOW", INSTALL_MOBILE_APP: "INSTALL_NOW", INSTALL_APP: "INSTALL_NOW", WATCH_MORE: "WATCH_NOW", SEE_MORE: "VIEW_NOW", BUY_NOW: "SHOP_NOW", BUY_TICKETS: "GET_TICKETS_NOW" };
export function tiktokCta(code: string): string | null {
  const c = TIKTOK_ALIASES[code.toUpperCase()] ?? code.toUpperCase();
  return TIKTOK_CTAS.has(c) ? c : null;
}
export const someOf = (xs: Iterable<string>) => [...xs].slice(0, 8).join(", ");

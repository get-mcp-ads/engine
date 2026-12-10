const SHEET_CARD =
  "The person sees the export card: they create the export with its Create export button, which runs start_sheet_export itself. " +
  "Do not ask them to confirm in chat and do not repeat the report. In one sentence, name what is still missing in the card, if anything. " +
  "If they confirm in chat instead, call start_sheet_export with this revision: it never creates a second file.";

const LAUNCH_CARD =
  "The person sees the proposal card: they approve it with its Approve button, which runs publish_campaign_launch itself. " +
  "Do not restate the proposal or ask for approval in chat. In one or two sentences, list only the open questions, if any. " +
  "If they approve in chat instead, call publish_campaign_launch with this revision and approvalHash.";

const FIGURES_CARD =
  "The person sees these figures in the card. Answer with the takeaway and the next step in one to three sentences; do not re-list items or rewrite the numbers.";

const MEDIA_CARD =
  "The person picks media in the card and sends the selection back. Wait for it; do not choose media yourself or list the files. " +
  "The card copies cloud files and follows the import itself: do not call import_launcher_media or get_launcher_media_import for it; read import.readyMediaIds from its context.";

const REVIEW_CARD =
  FIGURES_CARD + " When the card asks to record a decision (its context holds request.action record_decision), draft it from the evidence it shares " +
  "and save it with save_business_decision using the fields given there, without asking again in chat.";

const PLAN_CARD =
  "The person sees the media plan card: totals per platform, lines, naming, open questions, then the proposals and the creation's progress. " +
  "Say what you do as you go, in one short line per step, while you work on the plan; never minutes of silence. " +
  "Each line's created says how its budget reaches the platform: daily is that amount a day, lifetime is the line's exact total. " +
  "The server spends the plan's total to the cent, never less and never more: do not tell the person a daily budget may miss it. " +
  "Ask only the open questions, one at a time, and apply answers with update_media_plan. The card validates, prepares and launches with its own buttons: " +
  "do not ask for a second confirmation in chat. If they approve in chat instead, call launch_media_plan with the proposals' revisions and approval hashes. " +
  "The card refreshes itself after a change made from the chat (update, prepare, launch): do not open it again for that. " +
  "The server copies the files at the creatives' links and binds them once copied: do not import or bind them yourself. " +
  "While files copy, wait for them: the whole plan then launches in one approval; do not offer to launch the ready lines alone. " +
  "When the card says in the conversation that the creation ended, answer with a short recap: what was created paused on each platform, " +
  "and anything refused with what to change. Read get_media_plan if you need the detail; do not open the card again.";

export const CARD_FOLLOW_UPS: ReadonlySet<string> = new Set([
  "revise_campaign_launch", "set_campaign_launch_destination", "set_campaign_launch_activation",
  "publish_campaign_launch", "continue_campaign_launch", "reconcile_campaign_launch_step",
  "retry_campaign_launch_step", "cancel_campaign_launch",
  "import_launcher_media", "get_launcher_media_import",
  "update_sheet_export", "start_sheet_export", "manage_sheet_export",
]);

const FOLLOWED = "The card already on screen follows this on its own: do not open it again to show it.";

const FOLLOW_GUIDANCE: Record<string, string> = {
  revise_campaign_launch:
    "The proposal card on screen loads this revision on its own, with its Approve button. Do not open it again, restate the proposal or ask for approval in chat. " +
    "If they approve in chat instead, call publish_campaign_launch with this revision and approvalHash.",
  update_sheet_export:
    "The export card on screen loads this revision on its own, with its Create export button. Do not open it again or ask them to confirm in chat. " +
    "If they confirm in chat instead, call start_sheet_export with this revision.",
};

export function followGuidance(name: string): string | null {
  return CARD_FOLLOW_UPS.has(name) ? FOLLOW_GUIDANCE[name] ?? FOLLOWED : null;
}

const AD_PREVIEW_CARD =
  "The person sees this ad in the card, placement by placement. Answer in one or two sentences with what stands out; do not describe each placement or repeat its links. " +
  "When the card shows no preview, say why from preview.warnings.";
const PRODUCT_SET_CARD =
  "The person sees the products of this set in the card, with their eligibility, prices and availability, and pages through them there. Answer in one or two sentences; do not list the products, prices or issues again.";
const DONE_IN_CARD = " Actions the person already took in the card are in its context; do not repeat them.";

const GUIDANCE: Record<string, string> = {
  prepare_sheet_export: SHEET_CARD,
  open_sheet_export: SHEET_CARD,
  prepare_campaign_launch: LAUNCH_CARD,
  open_campaign_launch: LAUNCH_CARD,
  open_ad_preview: AD_PREVIEW_CARD,
  open_product_set: PRODUCT_SET_CARD,
  open_daily_trends: FIGURES_CARD,
  get_creative_gallery: FIGURES_CARD,
  get_creative_performance: FIGURES_CARD,
  open_creative_view: FIGURES_CARD,
  create_creative_review: FIGURES_CARD,
  open_creative_review: FIGURES_CARD,
  create_business_review: REVIEW_CARD,
  open_business_review: REVIEW_CARD,
  create_landing_page_review: REVIEW_CARD,
  open_landing_page_review: REVIEW_CARD,
  open_media_plan: PLAN_CARD,
  import_media_plan: PLAN_CARD,
  update_media_plan: PLAN_CARD,
  prepare_media_plan_launch: PLAN_CARD,
  launch_media_plan: PLAN_CARD,
  list_launcher_source_files: MEDIA_CARD,
  list_launcher_account_media: MEDIA_CARD,
};

export function appGuidance(name: string, meta: Record<string, unknown> | undefined): string | null {
  const ui = meta?.ui as { resourceUri?: unknown } | undefined;
  if (!ui || typeof ui.resourceUri !== "string" || !ui.resourceUri) return null;
  return GUIDANCE[name] ? GUIDANCE[name] + DONE_IN_CARD : null;
}

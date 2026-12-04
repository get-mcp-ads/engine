import { describe, expect, it } from "vitest";
import { COCKPIT_APP_HTML } from "../src/cockpit-app-markup";
import { BUSINESS_APP_HTML } from "../src/business-app-markup";
import { CREATIVE_APP_HTML } from "../src/creative-app-markup";
import { SHEET_APP_HTML } from "../src/sheet-app-markup";
import { LAUNCHER_HTML } from "../src/launcher/app-markup";
import { SOURCE_HTML } from "../src/launcher/source-app";

const APPS = { cockpit: COCKPIT_APP_HTML, business: BUSINESS_APP_HTML, creative: CREATIVE_APP_HTML, sheet: SHEET_APP_HTML, launcher: LAUNCHER_HTML, source: SOURCE_HTML };
const uncommented = (html: string) => html.replace(/\/\*[\s\S]*?\*\//g, "").replace(/<!--[\s\S]*?-->/g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");

describe("the plugin's apps and commerce", () => {
  it.each(Object.entries(APPS))("%s links to no plan, pricing, billing or trial page", (_name, html) => {
    expect(uncommented(html)).not.toMatch(/example\.com\/pricing|dashboard\/plan|launcher\/billing|pricingUrl|billingUrl|upgradeUrl|start_trial|review_upgrade/i);
  });
});

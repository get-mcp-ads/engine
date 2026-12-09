import { afterEach, describe, expect, it, vi } from "vitest";
import { SCENARIOS, call } from "./harness";

const LAT = 200;
const stable = (value: unknown) => JSON.parse(JSON.stringify(value).replace(/(executionTimeMs\\{0,2}":)\d+/g, (_m, key) => `${key}0`));
const budget: Record<string, number> = { list_accounts: 3, insights_campaigns_7d: 2, campaigns_active: 2, insights_account_yesterday: 2 };

describe("database round trips on the answer path", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
  for (const [key, scenario] of Object.entries(SCENARIOS)) {
    it(`${key} waits for at most ${budget[key]} sequential round trips`, async () => {
      await call(scenario.name, scenario.arguments, 0);
      const fast = await call(scenario.name, scenario.arguments, 0);
      const timed = await call(scenario.name, scenario.arguments, LAT);
      expect(timed.isError).toBe(false);
      expect(stable(timed.result)).toEqual(stable(fast.result));
      expect(Math.round((timed.ms - fast.ms) / LAT)).toBeLessThanOrEqual(budget[key]);
    }, 30000);
  }
});

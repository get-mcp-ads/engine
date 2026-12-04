import { expect, it, vi } from "vitest";
import worker from "../src/index";
import { sqlFor } from "../src/db";
it("holds requests and jobs without touching credentials during a coordinated migration", async () => {
  const env={GMA_RELEASE_MAINTENANCE:"1"};
  const response=await worker.fetch(new Request("https://mcp.example.com/mcp",{method:"POST",body:"{}"}),env);
  expect(response.status).toBe(503);expect(response.headers.get("retry-after")).toBe("120");
  const retryAll=vi.fn();await worker.queue({retryAll} as unknown as MessageBatch<unknown>,env);
  expect(retryAll).toHaveBeenCalledWith({delaySeconds:120});
  await worker.scheduled({} as ScheduledController,env);
  expect(()=>sqlFor(env)).toThrow("RELEASE_MAINTENANCE");
});

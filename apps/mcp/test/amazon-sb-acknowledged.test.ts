import { describe, expect, it } from "vitest";
import { acknowledged } from "../src/sources/amazon_ads/native-management";

describe("Amazon acknowledgements", () => {
  it("reads the Sponsored Brands v3 create and update replies, which Amazon applies", () => {
    expect(acknowledged({ createTargetSuccessResults: [{ targetId: "151476299837245", targetRequestIndex: 0 }], createTargetErrorResults: [] }, "targets", "targetId")).toBe("151476299837245");
    expect(acknowledged({ updateTargetSuccessResults: [{ targetId: "151476299837245" }], updateTargetErrorResults: [] }, "targets", "targetId")).toBe("151476299837245");
    expect(acknowledged({ createTargetSuccessResults: [{ targetId: "150939178439863" }], createTargetErrorResults: [] }, "negativeTargets", "targetId")).toBe("150939178439863");
  });
  it("never reports a reply with an error, or with several results, as one success", () => {
    expect(acknowledged({ createTargetSuccessResults: [], createTargetErrorResults: [{ code: "INVALID_ARGUMENT" }] }, "targets", "targetId")).toBeNull();
    expect(acknowledged({ createTargetSuccessResults: [{ targetId: "1" }, { targetId: "2" }], createTargetErrorResults: [] }, "targets", "targetId")).toBeNull();
  });
  it("still reads the older shapes", () => {
    expect(acknowledged([{ code: "SUCCESS", keywordId: "9" }], "keywords", "keywordId")).toBe("9");
    expect(acknowledged({ campaigns: { success: [{ campaignId: "7" }], error: [] } }, "campaigns", "campaignId")).toBe("7");
  });
});

import { googleTarget } from "./google";
import { microsoftTarget } from "./microsoft";
import { openaiTarget } from "./openai";
import { pinterestTarget } from "./pinterest";
import { redditTarget } from "./reddit";
import { snapchatTarget } from "./snapchat";
import { xTarget } from "./x";
import type { PlatformTarget } from "./shared";

export const OTHER_TARGETS: Record<string, PlatformTarget> = Object.fromEntries(
  [googleTarget, microsoftTarget, pinterestTarget, openaiTarget, snapchatTarget, xTarget, redditTarget].map(t => [t.platform, t]),
);

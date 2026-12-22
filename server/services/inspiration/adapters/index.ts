/**
 * 适配器注册与统一入口（specs/platform/inspiration-hub.md 规则 1 / 2）。
 */
import { InspirationFetchError } from "../errors";
import { runHaohaoxuePromptsAdapter } from "./haohaoxue";
import { runJsonFeedAdapter } from "./json-feed";
import { runRssAtomAdapter } from "./rss-atom";
import { runSeedanceCasesAdapter } from "./seedance";
import type { AdapterContext, AdapterResult } from "./types";
import { runYoumindReadmesAdapter } from "./youmind";

export type { AdapterContext, AdapterFetchDeps, AdapterResult } from "./types";

export async function runInspirationAdapter(ctx: AdapterContext): Promise<AdapterResult> {
  switch (ctx.kind) {
    case "seedance_cases":
      return runSeedanceCasesAdapter(ctx);
    case "json_feed":
      return runJsonFeedAdapter(ctx);
    case "rss_atom":
      return runRssAtomAdapter(ctx);
    case "haohaoxue_prompts":
      return runHaohaoxuePromptsAdapter(ctx);
    case "youmind_readmes":
      return runYoumindReadmesAdapter(ctx);
    default:
      throw new InspirationFetchError("invalid_payload", "Unsupported source kind");
  }
}

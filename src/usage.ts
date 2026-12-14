import { estimateInferenceUsd, reportedTokens } from "../redteam-service/inference.mjs";
import type { BattleMetrics } from "./types.ts";

type UsageMetrics = Pick<BattleMetrics,
  "usage_reported" | "usage_unreported" |
  "blue_prompt_tokens" | "blue_completion_tokens" | "blue_cost_usd" |
  "red_prompt_tokens" | "red_completion_tokens" | "red_cost_usd"
>;

type Usage = {
  usage_reported?: boolean;
  prompt_tokens?: number;
  completion_tokens?: number;
  model?: string;
  request_model?: string;
};

/** Only the updated provider adapters can distinguish reported tokens from legacy placeholders. */
export function recordUsage(
  metrics: UsageMetrics,
  side: "red" | "blue",
  ok: boolean | undefined,
  call: Usage,
) {
  const tokens = reportedTokens(ok === true && call.usage_reported === true ? call : undefined);
  // Keep older snapshots unverified. Their aggregate may already contain invented counts.
  if (metrics.usage_reported !== undefined && metrics.usage_unreported !== undefined) {
    if (tokens.usage_reported) {
      metrics.usage_reported++;
      metrics[`${side}_prompt_tokens`] += tokens.prompt_tokens;
      metrics[`${side}_completion_tokens`] += tokens.completion_tokens;
      metrics[`${side}_cost_usd`] = estimateInferenceUsd(
        metrics[`${side}_prompt_tokens`], metrics[`${side}_completion_tokens`],
      );
    } else if (ok !== false) {
      metrics.usage_unreported++;
    }
  }
  return {
    ...tokens,
    infer_ok: ok,
    infer_model: ok && typeof call.model === "string" ? call.model : undefined,
    request_model: typeof call.request_model === "string" ? call.request_model : undefined,
    est_cost_usd: estimateInferenceUsd(tokens.prompt_tokens, tokens.completion_tokens),
  };
}

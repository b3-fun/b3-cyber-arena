// @ts-check
// The Railway service also deploys on its own. Share the provider contract across both runtimes.

/** @param {{prompt_tokens?: number, completion_tokens?: number} | null | undefined} usage */
export function reportedTokens(usage) {
  const input = usage?.prompt_tokens;
  const output = usage?.completion_tokens;
  if (typeof input !== "number" || !Number.isSafeInteger(input) || input < 0 ||
      typeof output !== "number" || !Number.isSafeInteger(output) || output < 0) {
    return { usage_reported: false, prompt_tokens: 0, completion_tokens: 0 };
  }
  return { usage_reported: true, prompt_tokens: input, completion_tokens: output };
}

/** Illustrative token rates only. No VM or external hosting estimate.
 * @param {number} input
 * @param {number} output
 */
export function estimateInferenceUsd(input, output) {
  return (input + output * 3) / 10_000_000;
}

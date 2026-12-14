// @ts-check
// The Railway service also deploys on its own. Share the provider contract across both runtimes.

/**
 * @param {string} url
 * @param {Record<string, string>} headers
 * @param {{model: string, [key: string]: unknown}} body
 * @param {number} timeoutMs
 */
export async function postInference(url, headers, body, timeoutMs) {
  const signal = AbortSignal.timeout(timeoutMs);
  let model = body.model;
  while (true) {
    signal.throwIfAborted();
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...body, model }),
      signal,
    });
    const raw = await response.text();
    if (response.ok) {
      const data = JSON.parse(raw);
      return {
        ok: /** @type {const} */ (true),
        data,
        model: response.headers.get("x-b3os-model") || data?.model || model,
        requestModel: model,
      };
    }

    let error;
    try {
      error = JSON.parse(raw);
    } catch {
      // A proxy's non-JSON 404 does not indicate an unavailable alias.
    }
    const code = error?.error?.code ?? error?.code ?? (typeof error?.error === "string" ? error.error : undefined);
    if (model === "b3iq/default" && response.status === 404 && code === "model_not_available") {
      model = "b3os/default";
      continue;
    }
    return {
      ok: /** @type {const} */ (false),
      status: response.status,
      code: code || `http_${response.status}`,
      detail: error?.error?.message || error?.message || raw.slice(0, 320),
      requestModel: model,
    };
  }
}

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

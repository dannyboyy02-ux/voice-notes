import type { WorkStep } from "./steps";

/**
 * Plain words for a failed step, shown on the conversation in place of the raw error from the speech
 * service or the Claude API. The raw text stays in the database and is shown under Details.
 * Only failures the owner can act on are translated; anything else is shown as it came.
 */
export function explainFailure(step: WorkStep | null, raw: string | null): string | null {
  if (!raw) return null;
  const service = step === "transcribing"
    ? { name: "The speech service (AssemblyAI)", variable: "ASSEMBLYAI_API_KEY", console: "the AssemblyAI dashboard" }
    : step === "extracting"
      ? { name: "Claude", variable: "ANTHROPIC_API_KEY", console: "the Anthropic Console" }
      : null;
  if (!service) return raw;
  if (/\b401\b|authentication_error|invalid x-api-key|invalid api key|unauthori[sz]ed|authentication error|api token/i.test(raw)) {
    return `${service.name} refused the app's API key. Make a new key in ${service.console}, replace ${service.variable} in the Vercel project's environment variables, redeploy, then tap Retry.`;
  }
  if (/credit balance|insufficient (funds|credit)|billing|payment required|\b402\b/i.test(raw)) {
    return `${service.name} says the account is out of credit. Add credit in ${service.console}, then tap Retry.`;
  }
  if (/\b429\b|rate.?limit|overloaded|\b529\b/i.test(raw)) {
    return `${service.name} was busy. Tap Retry in a minute.`;
  }
  return raw;
}

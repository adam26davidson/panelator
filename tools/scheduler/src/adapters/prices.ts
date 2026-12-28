/** Spec 245 AC-5: US dollars per million tokens, fitted to the `costUSD` Claude Code writes in its result events. */
export interface ModelPrice {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}

export const CLAUDE_PRICES: Record<string, ModelPrice> = {
  "claude-fable-5-2": { input: 8, output: 40, cache_read: 0.2, cache_write: 16 },
  // Estimate 5.6 at 5.5 rates until result events establish the new rates.
  "claude-opus-5-6": { input: 4, output: 20, cache_read: 0.2, cache_write: 8 },
  "claude-opus-5-5": { input: 4, output: 20, cache_read: 0.2, cache_write: 8 },
  "claude-sonnet-5-6": { input: 2, output: 10, cache_read: 0.1, cache_write: 4 },
  "claude-sonnet-5-5": { input: 2, output: 10, cache_read: 0.1, cache_write: 4 },
};

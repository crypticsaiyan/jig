import type { Statistics } from "../provider/types";
import type { TokenBudget } from "./types";

export function spend(budget: TokenBudget, stats: Statistics): void {
  budget.used += stats.totalTokens;
  budget.costUsd += stats.costUsd;
  budget.promptTokens += stats.promptTokens;
  budget.cachedTokens += stats.cachedTokens;
  budget.cacheWriteTokens += stats.cacheWriteTokens;
}

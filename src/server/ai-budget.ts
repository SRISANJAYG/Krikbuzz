export interface BudgetLimits {
  requestsPerMinute: number;
  requestsPerDay: number;
  backgroundPerMinute: number;
  backgroundPerDay: number;
  tokensPerMinute: number;
  tokensPerDay: number;
  backgroundTokensPerMinute: number;
  backgroundTokensPerDay: number;
}

interface Entry {
  time: number;
  tokens: number;
  background: boolean;
}

export const minute = 60000;
export const day = 86400000;

// Limits are checked as one reservation so a rejected background call cannot
// consume part of the interactive allocation.
export class AiBudget {
  private entries: Entry[] = [];
  reserve(limits: BudgetLimits, now: number, tokens: number, background: boolean) {
    this.entries = this.entries.filter((entry) => entry.time > now - day);
    const recent = this.entries.filter((entry) => entry.time > now - minute);
    const fits = (entries: Entry[], requestLimit: number, tokenLimit: number) =>
      entries.length < requestLimit &&
      tokens + entries.reduce((total, entry) => total + entry.tokens, 0) <= tokenLimit;
    if (!fits(this.entries, limits.requestsPerDay, limits.tokensPerDay) ||
        !fits(recent, limits.requestsPerMinute, limits.tokensPerMinute)) return false;
    if (background && (
      !fits(this.entries.filter((entry) => entry.background), limits.backgroundPerDay, limits.backgroundTokensPerDay) ||
      !fits(recent.filter((entry) => entry.background), limits.backgroundPerMinute, limits.backgroundTokensPerMinute)
    )) return false;
    this.entries.push({ time: now, tokens, background });
    return true;
  }
}

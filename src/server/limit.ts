import { HttpError } from "./errors.js";
import { reserveSharedSlot } from "./redis.js";

export class RollingLimiter {
  private windows = new Map<string, number[]>();
  constructor(
    private count: number,
    private duration: number,
    private clock = Date.now,
  ) {}
  reserve(key: string) {
    const now = this.clock();
    const recent = (this.windows.get(key) || []).filter(
      (time) => time > now - this.duration,
    );
    if (recent.length >= this.count)
      throw new HttpError(
        429,
        "RATE_LIMIT",
        "Too many requests. Please wait and try again.",
      );
    if (this.windows.size >= 10000) {
      for (const [entry, times] of this.windows) {
        if (times.at(-1)! <= now - this.duration) this.windows.delete(entry);
      }
      if (this.windows.size >= 10000 && !this.windows.has(key))
        throw new HttpError(503, "BUSY", "Please try again shortly.");
    }
    recent.push(now);
    this.windows.set(key, recent);
  }
}
export function rateLimit(namespace: string, count: number, duration: number) {
  const local = new RollingLimiter(count, duration);
  return {
    reserve: async (key: string) => {
      if (process.env.REDIS_URL)
        await reserveSharedSlot(namespace, key, count, duration);
      else local.reserve(key);
    },
  };
}

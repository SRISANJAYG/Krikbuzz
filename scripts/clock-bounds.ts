export interface ClockBounds { lower: number; upper: number; samples: number }

// Offset is server wall clock minus client wall clock. The server generated its
// timestamp between client send/receive; no symmetric-network assumption needed.
export function intersectClock(
  current: ClockBounds,
  sent: number,
  received: number,
  server: number,
): ClockBounds {
  if (![sent, received, server].every(Number.isFinite) || received < sent)
    throw new Error("Invalid clock sample");
  const lower = Math.max(current.lower, server - received - 1);
  const upper = Math.min(current.upper, server - sent + 1);
  if (lower > upper) throw new Error("Clock samples disagree; latency is inconclusive");
  return { lower, upper, samples: current.samples + 1 };
}

export function upperLatency(received: number, broadcast: number, clock: ClockBounds, driftAllowance = 25) {
  return received + clock.upper + driftAllowance - broadcast;
}

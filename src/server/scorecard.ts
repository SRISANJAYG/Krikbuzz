import type { ScorecardDetails } from "../shared/types.js";

export interface ScoringDelivery {
  seq: number;
  over_number: number;
  batter_id: string;
  batter_runs: number;
  extra_runs: number;
  extra_type: string | null;
  legal: boolean;
  wicket: boolean;
}

// Exhibition rule: the final five fielders rotate one over each. Reconstructing
// from the over keeps historical and live figures identical without random names.
export function bowlingName(roster: string[], over: number) {
  const rotation = roster.slice(-5);
  return rotation[(over - 1) % rotation.length] || "Bowler unavailable";
}

export function scorecardDetails(deliveries: ScoringDelivery[], fielders: string[]): ScorecardDetails {
  const boundaries: ScorecardDetails["boundaries"] = {};
  const battingRuns = new Map<string, number>();
  const bowling = new Map<string, ScorecardDetails["bowler"]>();
  const overs = new Map<number, { name: string; balls: number; runs: number }>();
  let partnership = { runs: 0, balls: 0 };
  let lastStand = partnership;
  let lastWicket: ScorecardDetails["lastWicket"] = null;
  let runs = 0, wickets = 0, legalBalls = 0;
  let active = bowlingName(fielders, 1);
  for (const ball of deliveries) {
    active = bowlingName(fielders, ball.over_number);
    const bowler = bowling.get(active) || { name: active, legalBalls: 0, maidens: 0, runs: 0, wickets: 0 };
    const over = overs.get(ball.over_number) || { name: active, balls: 0, runs: 0 };
    const charged = ball.batter_runs + (["wide", "no-ball"].includes(ball.extra_type || "") ? ball.extra_runs : 0);
    bowler.runs += charged;
    bowler.legalBalls += Number(ball.legal);
    bowler.wickets += Number(ball.wicket);
    bowling.set(active, bowler);
    over.runs += charged;
    over.balls += Number(ball.legal);
    overs.set(ball.over_number, over);
    const batter = boundaries[ball.batter_id] ||= { fours: 0, sixes: 0 };
    batter.fours += Number(ball.batter_runs === 4);
    batter.sixes += Number(ball.batter_runs === 6);
    battingRuns.set(ball.batter_id, (battingRuns.get(ball.batter_id) || 0) + ball.batter_runs);
    runs += ball.batter_runs + ball.extra_runs;
    legalBalls += Number(ball.legal);
    partnership.runs += ball.batter_runs + ball.extra_runs;
    partnership.balls += Number(ball.legal);
    if (ball.wicket) {
      wickets++;
      lastWicket = { name: ball.batter_id, runs: battingRuns.get(ball.batter_id)!, teamRuns: runs, wicket: wickets, legalBalls };
      lastStand = partnership;
      partnership = { runs: 0, balls: 0 };
    }
  }
  for (const over of overs.values())
    if (over.balls === 6 && over.runs === 0) bowling.get(over.name)!.maidens++;
  return {
    boundaries,
    partnership: wickets === 10 ? lastStand : partnership,
    lastWicket,
    bowler: bowling.get(active) || { name: active, legalBalls: 0, maidens: 0, runs: 0, wickets: 0 },
  };
}

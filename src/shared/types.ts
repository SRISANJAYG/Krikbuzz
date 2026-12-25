export type Bucket = "0-5" | "6-10" | "11+";
export interface Target {
  innings: number;
  over: number;
  status: "open" | "locked" | "settled" | "void";
  // Optional so older saved score snapshots remain readable.
  fixture?: number;
  battingTeam?: number;
}
export interface Batter {
  name: string;
  runs: number;
  balls: number;
}
export interface Match {
  id: string;
  title: string;
  teams: string[];
  fixture: number;
  innings: number;
  runs: number;
  wickets: number;
  legalBalls: number;
  lastSeq: number;
  battingTeam: number;
  completed: boolean;
  target: number | null;
  result: string | null;
  striker: number;
  nonStriker: number;
  batters: Batter[];
  predictionTargets: Target[];
  details?: ScorecardDetails;
}

export interface ScorecardDetails {
  boundaries: Record<string, { fours: number; sixes: number }>;
  partnership: { runs: number; balls: number };
  bowler: { name: string; legalBalls: number; maidens: number; runs: number; wickets: number };
  lastWicket: { name: string; runs: number; teamRuns: number; wicket: number; legalBalls: number } | null;
}

export interface BallEvent {
  type: "ball";
  seq: number;
  innings: number;
  over: number;
  batter: string;
  batterRuns: number;
  extraRuns: number;
  extraType: "wide" | "no-ball" | null;
  legal: boolean;
  wicket: boolean;
  score: Match;
  commentary: string | null;
  commentarySource?: CommentarySource | null;
  broadcastAt?: number;
  broadcastMonotonicNs?: string;
}
export type CommentarySource = "provider" | "fallback" | "legacy";
export interface User {
  id: string;
  email: string;
  name: string;
  role: "fan" | "admin";
}
export interface Standing {
  userId: string;
  name: string;
  points: number;
  rank: number;
}
export interface Leaderboard {
  type: "leaderboard";
  version: number;
  standings: Standing[];
}
export interface ChatMessage {
  type: "chat";
  id: string;
  name: string;
  text: string;
  createdAt: string;
}
export interface Pick extends Target {
  id: string;
  bucket: Bucket;
  points: number | null;
}
export interface InningsSummary {
  type: "summary";
  innings: number;
  fixture: number;
  team: string;
  runs: number;
  wickets: number;
  legalBalls: number;
  highlights: string[];
  source: "hosted" | "fallback";
}
export type SocketEvent =
  | BallEvent
  | Leaderboard
  | ChatMessage
  | InningsSummary
  | { type: "commentary"; seq: number; text: string; source?: CommentarySource }
  | { type: "history"; messages: ChatMessage[] }
  | { type: "watermark"; seq: number }
  | { type: "error"; message: string };

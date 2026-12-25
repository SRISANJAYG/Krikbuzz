import type { BallEvent, InningsSummary, Match } from "../shared/types";
import { useState } from 'react';

export function MatchInsights({
  score,
  feed,
  summaries,
}: {
  score: Match | null;
  feed: BallEvent[];
  summaries: InningsSummary[];
}) {
  const [selectedInnings, setSelectedInnings] = useState<number | null>(null);
  const latest = summaries.find((summary) => summary.innings === selectedInnings) || summaries[0];
  const recent = feed
    .filter((ball) => ball.innings === score?.innings)
    .slice(-12);
  return (
    <section className="insights-card" aria-label="Match insights">
      {latest ? (
        <>
          <div className="insights-heading">
            <p className="eyebrow">{score && latest.fixture !== score.fixture ? "PREVIOUS FIXTURE RECAP" : `${latest.innings % 2 ? "FIRST" : "SECOND"} INNINGS RECAP`}</p>
          <select className="recap-select" aria-label="Choose innings recap" value={latest.innings} onChange={(event) => setSelectedInnings(Number(event.target.value))}>
            {summaries.map((summary) => <option key={summary.innings} value={summary.innings}>Match {summary.fixture} · {summary.innings % 2 ? "1st" : "2nd"} innings</option>)}
          </select>
          </div>
          <div className="recap-score">
            <div>
              <h2>{latest.team}</h2>
              <span>
                {Math.floor(latest.legalBalls / 6)}.{latest.legalBalls % 6}{" "}
                overs
              </span>
            </div>
            <strong>
              {latest.runs}
              <small>/{latest.wickets}</small>
            </strong>
          </div>
          <ul className="highlights">
            {latest.highlights.map((highlight, index) => (
              <li key={highlight}>
                <span
                  className={`highlight-icon highlight-${index}`}
                  aria-hidden="true"
                >
                  {["◇", "↗", "✦"][index]}
                </span>
                <p>{highlight}</p>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <>
          <p className="eyebrow">FROM THE MIDDLE</p>
          <h2>The rhythm of the innings</h2>
          <p className="insight-description">
            {score?.completed
              ? "Preparing the innings recap…"
              : "A closer look at the latest deliveries."}
          </p>
          <div
            className="rhythm-chart"
            aria-label="Runs from recent deliveries"
          >
            {recent.map((ball) => (
              <div className="rhythm-column" key={ball.seq}>
                <span>
                  {ball.wicket ? "W" : ball.batterRuns + ball.extraRuns}
                </span>
                <div
                  className={ball.wicket ? "rhythm-wicket" : ""}
                  style={{
                    height: `${Math.max(6, (ball.batterRuns + ball.extraRuns) * 12)}px`,
                  }}
                />
                <small>{Math.floor(ball.score.legalBalls / 6)}.{ball.score.legalBalls % 6}</small>
              </div>
            ))}
          </div>
          {!recent.length && (
            <p className="muted small">The first delivery is on its way.</p>
          )}
          <p className="small muted">
            Last {recent.length} deliveries · Team runs including extras
          </p>
        </>
      )}
    </section>
  );
}

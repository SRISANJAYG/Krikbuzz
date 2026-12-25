import { useState } from "react";
import type { BallEvent } from "../shared/types";

export function deliveryMark(ball: BallEvent) {
  if (ball.wicket) return "W";
  if (ball.extraType === "wide") return "Wd";
  if (ball.extraType === "no-ball") return "Nb";
  return String(ball.batterRuns);
}
export function deliveryClass(ball: BallEvent) {
  if (ball.wicket) return "wicket";
  if (ball.extraType) return "extra";
  if (ball.batterRuns === 6) return "six";
  if (ball.batterRuns === 4) return "four";
  return "ordinary";
}
function deliveryTitle(ball: BallEvent) {
  if (ball.wicket) return "Wicket";
  if (ball.extraType === "wide") return "Wide";
  if (ball.extraType === "no-ball") return "No-ball";
  const names: Record<number, string> = { 0: "Dot ball", 4: "Four", 6: "Six" };
  return (
    names[ball.batterRuns] ||
    `${ball.batterRuns} run${ball.batterRuns === 1 ? "" : "s"}`
  );
}
const keyMoment = (ball: BallEvent) =>
  ball.wicket || ball.batterRuns >= 4 || Boolean(ball.extraType);

export function BallFeed({
  feed,
  sequence,
}: {
  feed: BallEvent[];
  sequence: number;
}) {
  const [momentsOnly, setMomentsOnly] = useState(false);
  const groups = new Map<string, BallEvent[]>();
  for (const ball of [...feed].reverse()) {
    const key = `${ball.innings}:${ball.over}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(ball);
  }
  const visible = [...groups.values()]
    .map((balls) => ({
      latest: balls[0],
      balls: momentsOnly ? balls.filter(keyMoment) : balls,
    }))
    .filter((group) => group.balls.length)
    .slice(0, 6);
  return (
    <>
      <div className="feed-heading">
        <h2>Ball by ball</h2>
      </div>
      <div className="feed-toolbar" role="group" aria-label="Delivery filters">
        <button
          aria-pressed={!momentsOnly}
          onClick={() => setMomentsOnly(false)}
        >
          All deliveries
        </button>
        <button aria-pressed={momentsOnly} onClick={() => setMomentsOnly(true)}>
          Key moments
        </button>
        <span className="feed-legend">
          <i /> Fours <i className="legend-six" /> Sixes <i className="legend-wicket" /> Wickets
        </span>
      </div>
      {!visible.length && (
        <p className="empty">
          {momentsOnly
            ? "Boundaries, wickets, and extras will appear here."
            : "The first delivery is on its way."}
        </p>
      )}
      <div
        className="feed"
        role="region"
        aria-label="Delivery feed"
        tabIndex={0}
      >
        {visible.map(({ latest, balls }) => (
          <section
            className="over-group"
            key={`${latest.innings}:${latest.over}`}
            aria-label={`${latest.score.battingTeam === 0 ? "First" : "Second"} innings over ${latest.over}`}
          >
            <div className="over-heading">
              <span>
                Over {latest.over}
                <small>{latest.score.battingTeam === 0 ? "1st" : "2nd"} innings · Match {latest.score.fixture}</small>
              </span>
              <strong>
                {latest.score.runs}/{latest.score.wickets}
              </strong>
            </div>
            <ol className="delivery-list">
              {balls.map((ball) => (
                <li
                  key={ball.seq}
                  className={ball.seq === sequence ? "latest-delivery" : ""}
                >
                  <div className="delivery-meta">
                    <strong>
                      {Math.floor(ball.score.legalBalls / 6)}.
                      {ball.score.legalBalls % 6}
                    </strong>
                  </div>
                  <span
                    className={`delivery-mark ${deliveryClass(ball)}`}
                  >
                    {deliveryMark(ball)}
                  </span>
                  <div className="delivery-copy">
                    <strong>
                      {deliveryTitle(ball)}
                      <span className="feed-batter">{ball.batter}</span>
                    </strong>
                    <p>
                      {ball.commentary ||
                        `${ball.score.teams[ball.score.battingTeam]} ${ball.score.runs}/${ball.score.wickets}.`}
                    </p>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))}
      </div>
    </>
  );
}

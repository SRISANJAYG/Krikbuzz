import type { Match } from "../shared/types";

const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;

export function AtCrease({ score }: { score: Match | null }) {
  const details = score?.details;
  const bowler = details?.bowler;
  return (
    <section className="side-card crease-card" aria-label="At the crease">
      <p className="eyebrow">AT THE CREASE</p>
      <h2>The partnership</h2>
      {score ? <>
        <p className="partnership-summary">
          {score.wickets === 10 ? "Last partnership" : "Partnership"}: {details ? `${details.partnership.runs} ${details.partnership.runs === 1 ? "run" : "runs"} (${details.partnership.balls} ${details.partnership.balls === 1 ? "ball" : "balls"})` : "Updating…"}
        </p>
        <table className="batters" aria-label="Batting figures">
          <thead><tr><th scope="col">Batter</th>{["R", "B", "4s", "6s", "SR"].map((label) => <th scope="col" key={label}><abbr title={{ R: "Runs", B: "Balls faced", "4s": "Fours", "6s": "Sixes", SR: "Strike rate" }[label]}>{label}</abbr></th>)}</tr></thead>
          <tbody>{[score.striker, score.nonStriker].map((index, position) => {
            const batter = score.batters[index];
            const boundaries = details?.boundaries[batter?.name];
            return <tr key={index}>
              <th scope="row">{batter?.name}{position === 0 && !score.completed && <span className="striker" aria-label="On strike"> ●</span>}</th>
              <td>{batter?.runs ?? "—"}</td><td>{batter?.balls ?? "—"}</td>
              <td>{details ? boundaries?.fours ?? 0 : "—"}</td><td>{details ? boundaries?.sixes ?? 0 : "—"}</td>
              <td>{batter?.balls ? (batter.runs * 100 / batter.balls).toFixed(1) : "—"}</td>
            </tr>;
          })}</tbody>
        </table>
        <p className="small muted crease-note">{score.completed ? "Innings complete" : "● On strike"}</p>
        <div className="bowling-section">
          <h3>Bowling</h3>
          <p className="bowler-name">{bowler?.name || "Updating…"}</p>
          <dl className="bowling-figures" aria-label="Bowling figures">
            {[
              ["O", "Overs", bowler ? overs(bowler.legalBalls) : "—"],
              ["M", "Maiden overs", bowler?.maidens ?? "—"],
              ["R", "Runs conceded", bowler?.runs ?? "—"],
              ["W", "Wickets", bowler?.wickets ?? "—"],
              ["Econ", "Economy rate", bowler?.legalBalls ? (bowler.runs * 6 / bowler.legalBalls).toFixed(2) : "—"],
            ].map(([label, title, value]) => <div key={label}><dt><abbr title={String(title)}>{label}</abbr></dt><dd>{value}</dd></div>)}
          </dl>
        </div>
      </> : <p className="muted">Waiting for the scorecard…</p>}
    </section>
  );
}

import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Match, User, Pick, Bucket, BallEvent } from "../shared/types";
import { api, ApiError, useMatch } from "./useMatch";
import { MatchInsights } from "./MatchInsights";
import "@fontsource/dm-sans/latin-400.css";
import "@fontsource/dm-sans/latin-500.css";
import "@fontsource/dm-sans/latin-600.css";
import "@fontsource/dm-sans/latin-700.css";
import "@fontsource/space-grotesk/latin-500.css";
import "@fontsource/space-grotesk/latin-600.css";
import "./style.css";

const tabs = ["Ball Feed", "Predict", "Leaderboard", "Chat", "Ask"] as const;
const buckets: Bucket[] = ["0-5", "6-10", "11+"];
const overs = (balls: number) => `${Math.floor(balls / 6)}.${balls % 6}`;
const mark = (ball: BallEvent) =>
  ball.wicket
    ? "W"
    : ball.extraType === "wide"
      ? "Wd"
      : ball.extraType === "no-ball"
        ? "Nb"
        : String(ball.batterRuns);
interface Session {
  token: string;
  user: User;
}
function readSession(): Session | null {
  try {
    return JSON.parse(sessionStorage.getItem("krikbuzz:session") || "null");
  } catch {
    return null;
  }
}
function Auth({
  close,
  onSession,
}: {
  close: () => void;
  onSession: (session: Session) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      onSession(
        await api<Session>(`/auth/${signup ? "signup" : "login"}`, data),
      );
      close();
    } catch (cause) {
      setError((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog ref={dialog} onCancel={close} aria-labelledby="auth-title">
      <button className="close" onClick={close} aria-label="Close sign in">
        ×
      </button>
      <p className="eyebrow">JOIN THE CONVERSATION</p>
      <h2 id="auth-title">
        {signup ? "Find your place in the stands." : "Welcome back."}
      </h2>
      <form onSubmit={submit}>
        {signup && (
          <label>
            Name
            <input
              name="name"
              minLength={2}
              maxLength={60}
              required
              autoComplete="name"
            />
          </label>
        )}
        <label>
          Email
          <input name="email" type="email" required autoComplete="email" />
        </label>
        <label>
          Password
          <input
            name="password"
            type="password"
            minLength={signup ? 8 : 1}
            maxLength={128}
            required
            autoComplete={signup ? "new-password" : "current-password"}
          />
        </label>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button disabled={busy} className="primary">
          {busy ? "Please wait…" : signup ? "Create account" : "Sign in"}
        </button>
      </form>
      <button
        className="text-button"
        onClick={() => {
          setSignup(!signup);
          setError("");
        }}
      >
        {signup ? "Already a fan? Sign in" : "New here? Create an account"}
      </button>
    </dialog>
  );
}
function Predictions({
  score,
  session,
  signIn,
}: {
  score: Match;
  session: Session | null;
  signIn: () => void;
}) {
  const [picks, setPicks] = useState<Pick[]>([]);
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  const targets = JSON.stringify(score.predictionTargets);
  useEffect(() => {
    let active = true;
    if (!session) {
      setPicks([]);
      return;
    }
    api<{ picks: Pick[] }>(
      "/matches/demo/predictions",
      undefined,
      session.token,
    )
      .then((data) => {
        if (active) setPicks(data.picks);
      })
      .catch((error: Error) => {
        if (active) setFeedback(error.message);
      });
    return () => {
      active = false;
    };
  }, [session, targets, revision]);
  async function pick(innings: number, over: number, bucket: Bucket) {
    if (!session) {
      signIn();
      return;
    }
    setBusy(true);
    setFeedback("");
    try {
      await api(
        "/matches/demo/predictions",
        { innings, over, bucket },
        session.token,
      );
      setFeedback("Your pick is in. Good luck!");
      setRevision((value) => value + 1);
    } catch (cause) {
      setFeedback((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="panel-content">
      <div className="section-heading">
        <div>
          <p className="eyebrow">BACK YOUR INSTINCT</p>
          <h2>What will the next over bring?</h2>
        </div>
        <span className="small muted">10 pts exact · 3 pts adjacent</span>
      </div>
      <p className="muted">
        Choose the total runs in an over, including extras. Picks lock on its
        first delivery.
      </p>
      {score.predictionTargets.map((target) => {
        const saved = picks.find(
          (pick) =>
            pick.innings === target.innings && pick.over === target.over,
        );
        return (
          <section className="target" key={`${target.innings}:${target.over}`}>
            <div className="row">
              <h3>
                Innings {target.innings} · Over {target.over}
              </h3>
              <span
                className={`pill ${target.status === "open" ? "open" : ""}`}
              >
                {saved && target.status === "open"
                  ? "Pick accepted"
                  : target.status}
              </span>
            </div>
            <div className="bucket-grid">
              {buckets.map((bucket) => (
                <button
                  key={bucket}
                  className={`bucket ${saved?.bucket === bucket ? "selected" : ""}`}
                  disabled={busy || !!saved || target.status !== "open"}
                  onClick={() => void pick(target.innings, target.over, bucket)}
                >
                  <strong>{bucket}</strong>
                  <span>runs</span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
      {!score.predictionTargets.length && (
        <p className="empty">
          The next voting window opens with the next innings.
        </p>
      )}
      {feedback && (
        <p role="status" className="notice">
          {feedback}
        </p>
      )}
      {picks.length > 0 && (
        <>
          <h3>Your picks</h3>
          <div className="pick-history">
            {picks.slice(0, 12).map((pick) => (
              <div className="row" key={pick.id}>
                <span>
                  Innings {pick.innings} · Over {pick.over}{" "}
                  <strong>{pick.bucket}</strong>
                </span>
                <span>
                  {pick.status === "open" ? "Accepted" : pick.status}
                  {pick.points !== null ? ` · ${pick.points} pts` : ""}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
      {!session && (
        <button className="primary" onClick={signIn}>
          Sign in to make a pick
        </button>
      )}
    </div>
  );
}
function App() {
  const {
    score,
    feed,
    messages,
    summaries,
    standings,
    connection,
    error,
    reconnect,
  } = useMatch();
  const [tab, setTab] = useState<(typeof tabs)[number]>("Ball Feed");
  const [session, setSession] = useState<Session | null>(readSession);
  const [auth, setAuth] = useState(false);
  const [chat, setChat] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [feedback, setFeedback] = useState("");
  const [busy, setBusy] = useState(false);
  const [hostedAi, setHostedAi] = useState<boolean | null>(null);
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    void api<{ hostedAi: boolean }>("/capabilities")
      .then((data) => setHostedAi(data.hostedAi))
      .catch(() => {});
  }, []);
  useEffect(() => {
    if (!session) return;
    void api<User>("/me", undefined, session.token).catch((error) => {
      if (error instanceof ApiError && error.status === 401) {
        setSession(null);
        sessionStorage.removeItem("krikbuzz:session");
      }
    });
  }, []);
  function signIn(value: Session) {
    setSession(value);
    sessionStorage.setItem("krikbuzz:session", JSON.stringify(value));
  }
  async function sendChat(event: React.FormEvent) {
    event.preventDefault();
    if (!session) {
      setAuth(true);
      return;
    }
    setBusy(true);
    setFeedback("");
    try {
      await api("/matches/demo/chat", { text: chat }, session.token);
      setChat("");
    } catch (cause) {
      setFeedback((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function ask(value: string) {
    if (!value.trim()) return;
    setQuestion(value);
    setBusy(true);
    setFeedback("");
    setAnswer("");
    try {
      setAnswer(
        (
          await api<{ answer: string }>("/matches/demo/ask", {
            question: value,
          })
        ).answer,
      );
    } catch (cause) {
      setFeedback((cause as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const currentBatters = score
    ? [score.striker, score.nonStriker].map((index) => score.batters[index])
    : [];
  return (
    <>
      <header className="site-header">
        <a className="brand" href="/" aria-label="Krikbuzz Live home">
          krikbuzz<span>LIVE</span>
        </a>
        <div className="header-right">
          <span className="tagline">A front-row seat. Every ball.</span>
          {session ? (
            <>
              <span className="user-name">{session.user.name}</span>
              <button
                className="header-button"
                onClick={() => {
                  setSession(null);
                  sessionStorage.removeItem("krikbuzz:session");
                }}
              >
                Sign out
              </button>
            </>
          ) : (
            <button className="header-button" onClick={() => setAuth(true)}>
              Sign in <span aria-hidden="true">↗</span>
            </button>
          )}
        </div>
      </header>
      <main>
        <p className="sr-only" role="status">
          {score?.result || ""}
        </p>
        <div className="page-heading">
          <div>
            <p className="eyebrow">THE EVENING EXHIBITION</p>
            <h1>A little closer to the game.</h1>
          </div>
          <span
            className={`connection ${connection === "Live" ? "connected" : ""}`}
            role="status"
          >
            <i />
            {connection}
          </span>
        </div>
        {error && (
          <div className="notice error" role="alert">
            {error}{" "}
            <button className="text-button" onClick={reconnect}>
              Reconnect
            </button>
          </div>
        )}
        <div className="match-overview">
          {score ? (
            <section className="scoreboard" aria-label="Live score">
              <div className="score-top">
                <span className="live-label">
                  <i />
                  LIVE SIMULATION
                </span>
                <span>
                  4 overs per innings <span className="separator">/</span>{" "}
                  Fixture {score.fixture}
                </span>
              </div>
              <div className="score-body">
                <div>
                  <div className="team-name">
                    <span className="team-icon">
                      {score.battingTeam === 0 ? "C" : "M"}
                    </span>
                    <h2>{score.teams[score.battingTeam]}</h2>
                    <span className="batting-label">BATTING</span>
                  </div>
                  <div className="big-score">
                    {score.runs}
                    <span>/{score.wickets}</span>
                    <span className="overs">
                      ({overs(score.legalBalls)} <small>OV</small>)
                    </span>
                  </div>
                  <p className="opponent">
                    vs <strong>{score.teams[1 - score.battingTeam]}</strong>
                  </p>
                </div>
                <div className="score-metrics">
                  <div>
                    <span>RUN RATE</span>
                    <strong>
                      {score.legalBalls
                        ? ((score.runs * 6) / score.legalBalls).toFixed(2)
                        : "—"}
                    </strong>
                  </div>
                  <div>
                    <span>INNINGS</span>
                    <strong>{score.innings % 2 ? "1st" : "2nd"}</strong>
                  </div>
                  {score.target && (
                    <div>
                      <span>TARGET</span>
                      <strong>{score.target}</strong>
                    </div>
                  )}
                </div>
              </div>
              <div className="score-bottom">
                <span>
                  {score.result ||
                    (score.target
                      ? `${Math.max(0, score.target - score.runs)} needed from ${24 - score.legalBalls} legal balls`
                      : "Coastal XI setting the pace. Metro XI will chase.")}
                </span>
                <span className="recent-balls" aria-label="Recent deliveries">
                  {feed
                    .filter((ball) => ball.innings === score.innings)
                    .slice(-6)
                    .map((ball) => (
                      <span
                        key={ball.seq}
                        className={`ball-chip ${ball.wicket ? "wicket" : ball.batterRuns >= 4 ? "boundary" : ""}`}
                      >
                        {mark(ball)}
                      </span>
                    ))}
                </span>
              </div>
            </section>
          ) : (
            <section className="loading-score" aria-label="Loading match">
              <p>Taking you to the crease…</p>
            </section>
          )}
          <MatchInsights score={score} feed={feed} summaries={summaries} />
        </div>
        <div className="content-grid">
          <section className="main-panel">
            <nav className="tabs" role="tablist" aria-label="Match views">
              {tabs.map((name, index) => (
                <button
                  key={name}
                  ref={(element) => {
                    tabRefs.current[index] = element;
                  }}
                  id={`tab-${index}`}
                  role="tab"
                  aria-selected={tab === name}
                  aria-controls={`panel-${index}`}
                  tabIndex={tab === name ? 0 : -1}
                  className={tab === name ? "active" : ""}
                  onClick={() => {
                    setTab(name);
                    setFeedback("");
                  }}
                  onKeyDown={(event) => {
                    let next = index;
                    if (event.key === "ArrowRight")
                      next = (index + 1) % tabs.length;
                    else if (event.key === "ArrowLeft")
                      next = (index - 1 + tabs.length) % tabs.length;
                    else if (event.key === "Home") next = 0;
                    else if (event.key === "End") next = tabs.length - 1;
                    else return;
                    event.preventDefault();
                    setTab(tabs[next]);
                    tabRefs.current[next]?.focus();
                  }}
                >
                  {name}
                </button>
              ))}
            </nav>
            <div
              role="tabpanel"
              id={`panel-${tabs.indexOf(tab)}`}
              aria-labelledby={`tab-${tabs.indexOf(tab)}`}
              tabIndex={0}
            >
              {tab === "Ball Feed" && (
                <>
                  <div className="feed-heading">
                    <h2>From the middle</h2>
                    <span className="small muted">
                      Applied #{score?.lastSeq ?? 0}
                    </span>
                  </div>
                  {!feed.length && (
                    <p className="empty">The first delivery is on its way.</p>
                  )}
                  <ol className="feed">
                    {[...feed]
                      .reverse()
                      .slice(0, 40)
                      .map((ball) => (
                        <li key={ball.seq}>
                          <div className="delivery-meta">
                            <strong>{overs(ball.score.legalBalls)}</strong>
                            <span>#{ball.seq}</span>
                          </div>
                          <span
                            className={`delivery-mark ${ball.wicket ? "wicket" : ball.batterRuns >= 4 ? "boundary" : ""}`}
                          >
                            {mark(ball)}
                          </span>
                          <div className="delivery-copy">
                            <div className="row">
                              <strong>
                                {ball.wicket
                                  ? "Wicket!"
                                  : ball.extraType === "wide"
                                    ? "Wide"
                                    : ball.extraType === "no-ball"
                                      ? "No-ball"
                                      : ball.batterRuns === 4
                                        ? "Four!"
                                        : ball.batterRuns === 6
                                          ? "Six!"
                                          : ball.batterRuns
                                            ? `${ball.batterRuns} run${ball.batterRuns === 1 ? "" : "s"}`
                                            : "Dot ball"}
                                <span className="feed-batter">
                                  {" "}
                                  · {ball.batter}
                                </span>
                              </strong>
                              <span className="small muted">
                                Inn {ball.innings}
                              </span>
                            </div>
                            <p>
                              {ball.commentary ||
                                `${ball.score.teams[ball.score.battingTeam]} ${ball.score.runs}/${ball.score.wickets}.`}
                            </p>
                          </div>
                        </li>
                      ))}
                  </ol>
                </>
              )}
              {tab === "Predict" && score && (
                <Predictions
                  score={score}
                  session={session}
                  signIn={() => setAuth(true)}
                />
              )}
              {tab === "Leaderboard" && (
                <div className="panel-content">
                  <p className="eyebrow">THE FANS KNOW</p>
                  <h2>Leaderboard</h2>
                  <p className="muted">
                    Points across completed overs. Equal points share a rank.
                  </p>
                  {!standings.standings.length ? (
                    <p className="empty">
                      Make a pick. The first points land when an over completes.
                    </p>
                  ) : (
                    <table>
                      <thead>
                        <tr>
                          <th>Rank</th>
                          <th>Fan</th>
                          <th>Points</th>
                        </tr>
                      </thead>
                      <tbody>
                        {standings.standings.map((row) => (
                          <tr
                            key={row.userId}
                            className={
                              row.userId === session?.user.id ? "your-row" : ""
                            }
                          >
                            <td>{row.rank}</td>
                            <td>
                              {row.name}
                              {row.userId === session?.user.id ? " (you)" : ""}
                            </td>
                            <td>{row.points}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
              {tab === "Chat" && (
                <div className="panel-content">
                  <div className="section-heading">
                    <div>
                      <p className="eyebrow">AROUND THE GROUND</p>
                      <h2>The conversation</h2>
                    </div>
                    <span className="pill">Moderated</span>
                  </div>
                  {hostedAi === false && (
                    <p className="notice">
                      Chat will open when hosted moderation is configured.
                    </p>
                  )}
                  <div className="chat-messages" aria-label="Chat messages">
                    {!messages.length && (
                      <p className="empty">
                        A good game deserves good company. Be the first to say
                        hello.
                      </p>
                    )}
                    {messages.map((message) => (
                      <article className="chat-message" key={message.id}>
                        <div className="row">
                          <strong>{message.name}</strong>
                          <time className="small muted">
                            {new Date(message.createdAt).toLocaleTimeString(
                              [],
                              { hour: "2-digit", minute: "2-digit" },
                            )}
                          </time>
                        </div>
                        <p>{message.text}</p>
                      </article>
                    ))}
                  </div>
                  {session ? (
                    <form className="inline-form" onSubmit={sendChat}>
                      <label className="sr-only" htmlFor="chat-message">
                        Your message
                      </label>
                      <input
                        id="chat-message"
                        value={chat}
                        onChange={(event) => setChat(event.target.value)}
                        maxLength={500}
                        placeholder="Share a thought from the stands…"
                        required
                      />
                      <button
                        className="primary"
                        disabled={busy || hostedAi === false}
                      >
                        {busy ? "Sending…" : "Send"}
                      </button>
                    </form>
                  ) : (
                    <button className="primary" onClick={() => setAuth(true)}>
                      Sign in to join the chat
                    </button>
                  )}
                </div>
              )}
              {tab === "Ask" && (
                <div className="panel-content">
                  <p className="eyebrow">ASK THE SCORECARD</p>
                  <h2>Your cricket questions. Match facts.</h2>
                  <p className="muted">
                    Answers come from this match’s recorded deliveries.
                  </p>
                  <div className="suggestions">
                    {[
                      "Who is the top scorer?",
                      "What is the run rate?",
                      "What happened recently?",
                    ].map((value) => (
                      <button
                        key={value}
                        disabled={busy}
                        onClick={() => void ask(value)}
                      >
                        {value} <span aria-hidden="true">↗</span>
                      </button>
                    ))}
                  </div>
                  <form
                    className="inline-form"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void ask(question);
                    }}
                  >
                    <label className="sr-only" htmlFor="question">
                      Ask about this match
                    </label>
                    <input
                      id="question"
                      value={question}
                      onChange={(event) => setQuestion(event.target.value)}
                      maxLength={500}
                      minLength={2}
                      placeholder="Ask about this match…"
                      required
                    />
                    <button className="primary" disabled={busy}>
                      {busy ? "Looking…" : "Ask"}
                    </button>
                  </form>
                  <div aria-live="polite">
                    {answer && (
                      <div className="answer">
                        <span className="eyebrow">FROM THE SCORECARD</span>
                        <p>{answer}</p>
                      </div>
                    )}
                  </div>
                </div>
              )}
              {feedback && (
                <p role="alert" className="notice error">
                  {feedback}
                </p>
              )}
            </div>
          </section>
          <aside>
            <section className="side-card">
              <p className="eyebrow">AT THE CREASE</p>
              <h2>The partnership</h2>
              {score ? (
                <>
                  <table className="batters">
                    <thead>
                      <tr>
                        <th>Batter</th>
                        <th>R</th>
                        <th>B</th>
                      </tr>
                    </thead>
                    <tbody>
                      {currentBatters.map((batter, index) => (
                        <tr key={index}>
                          <td>
                            {batter?.name}
                            {index === 0 && (
                              <span className="striker" aria-label="On strike">
                                {" "}
                                ●
                              </span>
                            )}
                          </td>
                          <td>{batter?.runs}</td>
                          <td>{batter?.balls}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <p className="small muted">
                    {score.completed ? "Innings complete" : "● On strike"}
                  </p>
                </>
              ) : (
                <p className="muted">Waiting for the scorecard…</p>
              )}
            </section>
            <section className="side-card predict-card">
              <span className="mini-icon" aria-hidden="true">
                ↗
              </span>
              <p className="eyebrow">YOUR CALL</p>
              <h2>
                Read the game.
                <br />
                Call the over.
              </h2>
              <p>
                Pick the runs. Climb the standings. Every over is a fresh
                chance.
              </p>
              <button onClick={() => setTab("Predict")}>
                Make your prediction <span aria-hidden="true">→</span>
              </button>
            </section>
            <p className="aside-note">
              An automatic exhibition with two four-over innings. Scores update
              delivery by delivery.
            </p>
          </aside>
        </div>
      </main>
      <footer>
        <a className="footer-brand" href="/">
          krikbuzz
        </a>
        <span>For the love of the game.</span>
        <span>Live simulation · Original teams</span>
      </footer>
      {auth && <Auth close={() => setAuth(false)} onSession={signIn} />}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

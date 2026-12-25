import { useEffect, useState } from "react";
import type {
  BallEvent,
  ChatMessage,
  Leaderboard,
  Match,
  SocketEvent,
  InningsSummary,
} from "../shared/types";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(
  path: string,
  body?: unknown,
  token?: string,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method: body === undefined ? "GET" : "POST",
    signal,
    headers: {
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok)
    throw new ApiError(
      response.status,
      data.error?.message || "The request failed. Please try again.",
    );
  return data;
}
interface SavedMatch {
  score: Match;
  feed: BallEvent[];
  cursor: number;
}
export function useMatch() {
  const [score, setScore] = useState<Match | null>(null);
  const [feed, setFeed] = useState<BallEvent[]>([]);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [summaries, setSummaries] = useState<InningsSummary[]>([]);
  const [standings, setStandings] = useState<Leaderboard>({
    type: "leaderboard",
    version: -1,
    standings: [],
  });
  const [connection, setConnection] = useState("Connecting");
  const [error, setError] = useState("");
  const [reset, setReset] = useState(0);
  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let cursor = 0;
    let current: SavedMatch | null = null;
    let delay = 500;
    const controller = new AbortController();
    const commentary = new Map<number, string>();
    function save() {
      if (!current) return;
      setScore(current.score);
      setFeed(current.feed);
      try {
        localStorage.setItem("krikbuzz:demo:v1", JSON.stringify(current));
      } catch {
        /* Recovery can use the server if storage is full. */
      }
    }
    function mergeChat(incoming: ChatMessage[]) {
      setMessages((previous) =>
        [
          ...new Map(
            [...previous, ...incoming].map((message) => [message.id, message]),
          ).values(),
        ]
          .sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
          .slice(-100),
      );
    }
    function mergeSummaries(incoming: InningsSummary[]) {
      setSummaries((previous) =>
        [
          ...new Map(
            [...previous, ...incoming].map((summary) => [
              summary.innings,
              summary,
            ]),
          ).values(),
        ]
          .sort((a, b) => b.innings - a.innings)
          .slice(0, 4),
      );
    }
    async function connect() {
      if (stopped) return;
      try {
        if (!current) {
          const matches = await api<Match[]>(
            "/matches",
            undefined,
            undefined,
            controller.signal,
          );
          const match = matches.find((item) => item.id === "demo");
          if (!match) throw new Error("The demo match is unavailable.");
          try {
            const saved = JSON.parse(
              localStorage.getItem("krikbuzz:demo:v1") || "null",
            ) as SavedMatch | null;
            if (
              saved &&
              Number.isSafeInteger(saved.cursor) &&
              saved.cursor >= 0 &&
              saved.cursor <= match.lastSeq &&
              saved.score?.lastSeq === saved.cursor &&
              Array.isArray(saved.feed)
            )
              current = saved;
          } catch {
            /* Start from a server snapshot when stored state cannot be read. */
          }
          if (!current) {
            const history = await api<{ balls: BallEvent[] }>(
              `/matches/demo/balls?since=${Math.max(0, match.lastSeq - 40)}`,
              undefined,
              undefined,
              controller.signal,
            );
            const tail = history.balls.slice(-100);
            const last = tail.at(-1);
            current = {
              score: last?.score || match,
              cursor: last?.seq ?? match.lastSeq,
              feed: tail,
            };
          }
          cursor = current.cursor;
          save();
        }
        if (stopped) return;
        socket = new WebSocket(
          `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/ws?matchId=demo&since=${cursor}`,
        );
        socket.onopen = () => {
          delay = 500;
          setConnection("Live");
          setError("");
        };
        socket.onmessage = (message) => {
          const event = JSON.parse(message.data) as SocketEvent;
          if (event.type === "ball" && current) {
            if (event.seq <= cursor) return;
            if (event.seq !== cursor + 1) {
              socket?.close();
              return;
            }
            cursor = event.seq;
            const ball = {
              ...event,
              commentary: commentary.get(event.seq) || event.commentary,
            };
            commentary.delete(event.seq);
            current = {
              cursor,
              score: ball.score,
              feed: [...current.feed, ball].slice(-100),
            };
            save();
          } else if (event.type === "commentary" && current) {
            commentary.set(event.seq, event.text);
            current.feed = current.feed.map((ball) =>
              ball.seq === event.seq
                ? { ...ball, commentary: event.text }
                : ball,
            );
            if (commentary.size > 200)
              commentary.delete(commentary.keys().next().value!);
            save();
          } else if (event.type === "leaderboard")
            setStandings((old) => (event.version >= old.version ? event : old));
          else if (event.type === "chat") mergeChat([event]);
          else if (event.type === "history") mergeChat(event.messages);
          else if (event.type === "summary") mergeSummaries([event]);
          else if (event.type === "watermark" && event.seq > cursor)
            socket?.close();
          else if (event.type === "error") {
            setError(event.message);
            if (/ahead/.test(event.message)) {
              current = null;
              localStorage.removeItem("krikbuzz:demo:v1");
            }
          }
        };
        socket.onclose = () => {
          if (stopped) return;
          setConnection("Reconnecting");
          retry = setTimeout(() => void connect(), delay);
          delay = Math.min(delay * 2, 10000);
        };
        void api<{ summaries: InningsSummary[] }>(
          "/matches/demo/summaries",
          undefined,
          undefined,
          controller.signal,
        )
          .then((data) => {
            if (!stopped) mergeSummaries(data.summaries);
          })
          .catch(() => {});
        // Refresh visible commentary that may have completed during the disconnect.
        const oldest = current.feed[0]?.seq;
        if (oldest) {
          void api<{ balls: BallEvent[] }>(
            `/matches/demo/balls?since=${oldest - 1}`,
            undefined,
            undefined,
            controller.signal,
          )
            .then((history) => {
              if (!current || stopped) return;
              const text = new Map(
                history.balls
                  .filter((ball) => ball.commentary)
                  .map((ball) => [ball.seq, ball.commentary]),
              );
              current.feed = current.feed.map((ball) => ({
                ...ball,
                commentary: text.get(ball.seq) || ball.commentary,
              }));
              save();
            })
            .catch(() => {});
        }
      } catch (cause) {
        if (stopped) return;
        setError((cause as Error).message);
        setConnection("Reconnecting");
        retry = setTimeout(() => void connect(), delay);
        delay = Math.min(delay * 2, 10000);
      }
    }
    void connect();
    return () => {
      stopped = true;
      controller.abort();
      clearTimeout(retry);
      socket?.close();
    };
  }, [reset]);
  return {
    score,
    feed,
    messages,
    summaries,
    standings,
    connection,
    error,
    reconnect: () => setReset((value) => value + 1),
  };
}

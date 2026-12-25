CREATE TABLE delivery_archives (
  match_id text NOT NULL REFERENCES matches(id),
  fixture integer NOT NULL,
  first_seq integer NOT NULL,
  last_seq integer NOT NULL CHECK (last_seq >= first_seq),
  delivery_count integer NOT NULL CHECK (delivery_count > 0),
  sha256 text NOT NULL,
  payload bytea NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, fixture)
);
CREATE INDEX delivery_archive_ranges ON delivery_archives(match_id, last_seq);
CREATE INDEX pending_commentary ON deliveries(created_at, match_id, seq) WHERE commentary IS NULL;
CREATE INDEX pending_innings_summaries ON innings(id DESC) WHERE status='completed' AND summary IS NULL;
CREATE INDEX active_prediction_targets ON prediction_targets(match_id, innings, over_number) WHERE status IN ('open','locked');

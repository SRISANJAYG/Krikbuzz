ALTER TABLE innings ADD COLUMN summary jsonb;
CREATE INDEX innings_pending_summary ON innings(match_id,id) WHERE status='completed' AND summary IS NULL;

CREATE TABLE event_outbox (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  event jsonb NOT NULL,
  published_at timestamptz
);
CREATE INDEX event_outbox_pending ON event_outbox(id) WHERE published_at IS NULL;

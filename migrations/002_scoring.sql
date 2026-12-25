ALTER TABLE innings ADD COLUMN runs integer NOT NULL DEFAULT 0;
ALTER TABLE innings ADD COLUMN wickets integer NOT NULL DEFAULT 0;
ALTER TABLE innings ADD COLUMN legal_balls integer NOT NULL DEFAULT 0;
ALTER TABLE innings ADD COLUMN striker integer NOT NULL DEFAULT 0;
ALTER TABLE innings ADD COLUMN non_striker integer NOT NULL DEFAULT 1;
ALTER TABLE innings ADD COLUMN next_batter integer NOT NULL DEFAULT 2;
ALTER TABLE innings ADD COLUMN batters jsonb NOT NULL DEFAULT '[]';
ALTER TABLE innings ADD COLUMN result text;
UPDATE innings i SET batters = (
  SELECT jsonb_agg(jsonb_build_object('name', name, 'runs', 0, 'balls', 0))
  FROM matches m, jsonb_array_elements_text(m.rosters -> i.batting_team) AS name
  WHERE m.id = i.match_id
);
CREATE INDEX commentary_pending ON deliveries(match_id, seq) WHERE commentary IS NULL;
CREATE INDEX predictions_user ON predictions(match_id, user_id, innings DESC);

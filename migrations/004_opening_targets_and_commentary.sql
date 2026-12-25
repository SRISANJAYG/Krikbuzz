-- Prepare the same future innings that the scoring engine maintains. Never
-- reset a target's existing status or change the live score/cursor.
WITH upcoming AS (
  SELECT m.id AS match_id, m.rosters, m.fixture, m.current_innings, i.batting_team
  FROM matches m JOIN innings i ON i.match_id=m.id AND i.id=m.current_innings
), slots AS (
  SELECT match_id, rosters, current_innings+1 AS id, fixture, 1 AS team
  FROM upcoming WHERE batting_team=0
  UNION ALL
  SELECT match_id, rosters, current_innings+2-batting_team, fixture+1, 0
  FROM upcoming
)
INSERT INTO innings (match_id,id,fixture,batting_team,batters)
SELECT match_id,id,fixture,team,(
  SELECT jsonb_agg(jsonb_build_object('name',name,'runs',0,'balls',0) ORDER BY position)
  FROM jsonb_array_elements_text(rosters->team) WITH ORDINALITY AS roster(name,position)
)
FROM slots ON CONFLICT DO NOTHING;

INSERT INTO prediction_targets (match_id,innings,over_number,status)
SELECT i.match_id,i.id,1,'open'
FROM innings i JOIN matches m ON m.id=i.match_id
WHERE i.id > m.current_innings AND i.status='pending'
ON CONFLICT DO NOTHING;

ALTER TABLE deliveries ADD COLUMN commentary_source text
  CHECK (commentary_source IN ('provider','fallback','legacy'));
UPDATE deliveries SET commentary_source='legacy' WHERE commentary IS NOT NULL;

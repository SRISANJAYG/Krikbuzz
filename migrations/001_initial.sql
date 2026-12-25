CREATE TABLE users (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE CHECK (email = lower(email)),
  name text NOT NULL,
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE matches (
  id text PRIMARY KEY,
  title text NOT NULL,
  teams jsonb NOT NULL,
  rosters jsonb NOT NULL,
  fixture integer NOT NULL DEFAULT 1,
  current_innings integer NOT NULL DEFAULT 1,
  runs integer NOT NULL DEFAULT 0,
  wickets integer NOT NULL DEFAULT 0,
  legal_balls integer NOT NULL DEFAULT 0,
  last_seq integer NOT NULL DEFAULT 0
);

CREATE TABLE innings (
  match_id text NOT NULL REFERENCES matches(id),
  id integer NOT NULL,
  fixture integer NOT NULL,
  batting_team integer NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'completed')),
  PRIMARY KEY (match_id, id)
);

CREATE TABLE deliveries (
  match_id text NOT NULL,
  seq integer NOT NULL,
  innings integer NOT NULL,
  over_number integer NOT NULL,
  batter_id text NOT NULL,
  batter_runs integer NOT NULL CHECK (batter_runs >= 0),
  extra_runs integer NOT NULL CHECK (extra_runs >= 0),
  extra_type text CHECK (extra_type IN ('wide', 'no-ball', 'bye', 'leg-bye')),
  legal boolean NOT NULL,
  wicket boolean NOT NULL,
  snapshot jsonb NOT NULL,
  commentary text,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  FOREIGN KEY (match_id, innings) REFERENCES innings(match_id, id)
);
CREATE INDEX deliveries_innings_over ON deliveries(match_id, innings, over_number);

CREATE TABLE prediction_targets (
  match_id text NOT NULL,
  innings integer NOT NULL,
  over_number integer NOT NULL,
  status text NOT NULL CHECK (status IN ('open', 'locked', 'settled', 'void')),
  PRIMARY KEY (match_id, innings, over_number),
  FOREIGN KEY (match_id, innings) REFERENCES innings(match_id, id)
);

CREATE TABLE predictions (
  id uuid PRIMARY KEY,
  match_id text NOT NULL,
  innings integer NOT NULL,
  over_number integer NOT NULL,
  user_id uuid NOT NULL REFERENCES users(id),
  bucket text NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  UNIQUE (match_id, innings, over_number, user_id),
  FOREIGN KEY (match_id, innings, over_number)
    REFERENCES prediction_targets(match_id, innings, over_number)
);

CREATE TABLE prediction_results (
  prediction_id uuid PRIMARY KEY REFERENCES predictions(id),
  status text NOT NULL CHECK (status IN ('settled', 'void')),
  points integer NOT NULL CHECK (points IN (0, 3, 10))
);

CREATE TABLE chat (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  match_id text NOT NULL REFERENCES matches(id),
  user_id uuid NOT NULL REFERENCES users(id),
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX chat_history ON chat(match_id, id DESC);

INSERT INTO matches (id, title, teams, rosters)
VALUES ('demo', 'The evening exhibition', '["Coastal XI", "Metro XI"]',
  '[["A. Rao","K. Shah","M. Roy","D. Sen","R. Das","V. Nair","S. Patel","J. Singh","P. Bose","N. Ali","T. Dev"],
    ["I. Khan","S. Mehta","B. Kumar","A. Paul","H. Jain","F. Mir","L. Saha","G. Gill","U. Joshi","E. Lal","C. Rana"]]')
ON CONFLICT DO NOTHING;
INSERT INTO innings (match_id, id, fixture, batting_team, status)
VALUES ('demo', 1, 1, 0, 'active'), ('demo', 2, 1, 1, 'pending')
ON CONFLICT DO NOTHING;
INSERT INTO prediction_targets (match_id, innings, over_number, status)
VALUES ('demo', 1, 1, 'open'), ('demo', 2, 1, 'open')
ON CONFLICT DO NOTHING;

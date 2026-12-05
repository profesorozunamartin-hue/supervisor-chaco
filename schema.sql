CREATE TABLE IF NOT EXISTS checks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  run_id TEXT NOT NULL,
  system TEXT NOT NULL CHECK(system IN ('OPGC','MOP','SIO','BEPP')),
  checked_at TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('ok','partial','error')),
  payload TEXT NOT NULL,
  UNIQUE(run_id,system)
);
CREATE INDEX IF NOT EXISTS checks_system_id ON checks(system,id DESC);
CREATE INDEX IF NOT EXISTS checks_checked_at ON checks(checked_at);

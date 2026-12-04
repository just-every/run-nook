-- Match rer's first-run marker schema so the archive inventory is stable
-- before the Worker starts, including immediately after a restore.
CREATE TABLE IF NOT EXISTS rer_first_run (hash TEXT PRIMARY KEY NOT NULL, applied_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS rer_first_run_rows (
  run TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE, fingerprints TEXT NOT NULL,
  PRIMARY KEY(run, name)
);

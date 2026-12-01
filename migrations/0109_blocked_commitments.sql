-- A blocker is a property of an accepted request and each version retains its value.
ALTER TABLE nook_outcome_versions ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0
  CHECK (blocked = 0 OR (blocked = 1 AND status = 'accepted'));
ALTER TABLE nook_erased_outcome_actions ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0
  CHECK (blocked = 0 OR (blocked = 1 AND status = 'accepted'));
ALTER TABLE nook_erased_outcomes ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0
  CHECK (blocked = 0 OR (blocked = 1 AND kind = 'commitment' AND status = 'accepted'));
ALTER TABLE nook_outcomes ADD COLUMN blocked INTEGER NOT NULL DEFAULT 0
  CHECK (blocked = 0 OR (blocked = 1 AND kind = 'commitment' AND status = 'accepted'));

DROP VIEW nook_outcome_history;
CREATE VIEW nook_outcome_history AS
  SELECT id,conversation,author,assignee,kind,body,source,source_version,version,status,deadline,blocked,0 AS erased FROM nook_outcomes
  UNION ALL
  SELECT id,conversation,NULL,NULL,kind,'',NULL,NULL,version,status,NULL,blocked,1 FROM nook_erased_outcomes;

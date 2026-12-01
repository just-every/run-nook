CREATE INDEX nook_outcome_due ON nook_outcomes(assignee,deadline)
 WHERE kind='commitment' AND status IN ('proposed','accepted') AND deadline IS NOT NULL;

-- An absent row is open. A row with no snooze date is dismissed for this version.
CREATE TABLE nook_request_followups (
 outcome TEXT PRIMARY KEY REFERENCES nook_outcomes(id) ON DELETE CASCADE,
 version INTEGER NOT NULL CHECK(version > 0),
 snooze_until INTEGER CHECK(snooze_until > 0)
);

CREATE TRIGGER nook_request_followup_superseded AFTER UPDATE OF version,assignee ON nook_outcomes
 WHEN OLD.version<>NEW.version OR OLD.assignee IS NOT NEW.assignee
 BEGIN
  DELETE FROM nook_request_followups WHERE outcome=OLD.id;
 END;

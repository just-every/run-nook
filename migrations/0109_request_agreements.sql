DROP VIEW nook_outcome_history;
ALTER TABLE nook_outcomes ADD COLUMN agreement TEXT;
ALTER TABLE nook_outcomes ADD COLUMN agreement_version INTEGER;

CREATE VIEW nook_outcome_history AS
SELECT id,conversation,author,assignee,kind,body,source,source_version,version,status,deadline,agreement,agreement_version,0 AS erased FROM nook_outcomes
UNION ALL SELECT id,conversation,NULL,NULL,kind,'',NULL,NULL,version,status,NULL,NULL,NULL,1 FROM nook_erased_outcomes;

CREATE INDEX nook_outcome_agreement ON nook_outcomes(agreement) WHERE agreement IS NOT NULL;
CREATE TRIGGER nook_outcome_agreement_erased AFTER DELETE ON nook_messages BEGIN
 UPDATE nook_outcomes SET agreement=NULL WHERE agreement=OLD.id;
END;

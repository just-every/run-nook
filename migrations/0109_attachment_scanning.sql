ALTER TABLE nook_attachments ADD COLUMN scan_status TEXT NOT NULL DEFAULT 'legacy'
 CHECK(scan_status IN ('legacy','scanning','clean','quarantined','failed'));
ALTER TABLE nook_attachments ADD COLUMN scan_after INTEGER NOT NULL DEFAULT 0;
ALTER TABLE nook_schedule_files ADD COLUMN scan_status TEXT NOT NULL DEFAULT 'legacy'
 CHECK(scan_status IN ('legacy','clean'));

-- Pre-upgrade reservations are still uploads in progress.
UPDATE nook_attachments SET scan_status='scanning' WHERE state='reserved';

DROP VIEW nook_attachment_history;
CREATE VIEW nook_attachment_history AS
 SELECT *,0 AS erased FROM nook_attachments
 UNION ALL SELECT id,conversation,author,message,'','application/octet-stream',0,NULL,0,'deleted',
 created,NULL,'erased:'||id,position,'legacy',0,1 FROM nook_erased_attachments;

CREATE INDEX nook_attachment_scan_queue ON nook_attachments(scan_after,id)
 WHERE scan_status='scanning' AND state IN ('staged','attached');

-- Status changes refresh existing message projections without adding unread work.
CREATE TRIGGER nook_attachment_scan_event AFTER UPDATE OF scan_status ON nook_attachments
 WHEN OLD.scan_status='scanning' AND NEW.scan_status<>'scanning' AND NEW.state='attached'
 BEGIN
  UPDATE nook_conversations SET seq=seq+1 WHERE id=NEW.conversation;
  INSERT INTO nook_events SELECT id,seq,'attachment-scan',NEW.message,NULL
   FROM nook_conversations WHERE id=NEW.conversation;
 END;

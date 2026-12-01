-- A scan lease changes only internal retry timing. Keep an in-progress
-- readable export valid until a verdict or other attachment field changes.
DROP TRIGGER nook_exit_change_nook_attachments_update;
CREATE TRIGGER nook_exit_change_nook_attachments_update AFTER UPDATE OF
 id,conversation,author,message,name,mime,size,sha256,expires,state,created,object_key,intent,position,scan_status
 ON nook_attachments
 BEGIN
  INSERT INTO nook_exit_changes(conversation,revision) SELECT OLD.conversation,1
   WHERE OLD.conversation IS NOT NULL ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
  INSERT INTO nook_exit_changes(conversation,revision) SELECT NEW.conversation,1
   WHERE NEW.conversation IS NOT NULL ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
 END;

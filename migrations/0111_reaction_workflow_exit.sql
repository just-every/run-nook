-- Readable workspace exports must be repeated after management records change.
-- Keep the revision in the existing scope clock with the other channel data.
CREATE TRIGGER nook_reaction_workflow_exit_insert AFTER INSERT ON nook_reaction_workflows BEGIN
 INSERT INTO nook_exit_changes VALUES(NEW.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER nook_reaction_workflow_exit_update AFTER UPDATE ON nook_reaction_workflows BEGIN
 INSERT INTO nook_exit_changes VALUES(NEW.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER nook_reaction_workflow_exit_delete AFTER DELETE ON nook_reaction_workflows BEGIN
 INSERT INTO nook_exit_changes VALUES(OLD.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER nook_reaction_run_exit_insert AFTER INSERT ON nook_reaction_workflow_runs BEGIN
 INSERT INTO nook_exit_changes VALUES(NEW.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER nook_reaction_run_exit_update AFTER UPDATE ON nook_reaction_workflow_runs BEGIN
 INSERT INTO nook_exit_changes VALUES(NEW.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
END;
CREATE TRIGGER nook_reaction_run_exit_delete AFTER DELETE ON nook_reaction_workflow_runs BEGIN
 INSERT INTO nook_exit_changes VALUES(OLD.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1;
END;

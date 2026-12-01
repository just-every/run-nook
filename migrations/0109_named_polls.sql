-- Allow named polls while preserving the mode, counts and closing state of existing polls.
CREATE TABLE nook_polls_with_named_mode(
 message TEXT PRIMARY KEY,conversation TEXT NOT NULL,creator TEXT,
 multiple INTEGER NOT NULL CHECK(multiple IN (0,1)),anonymous INTEGER NOT NULL CHECK(anonymous IN (0,1)),voters INTEGER NOT NULL DEFAULT 0 CHECK(voters>=0),
 closes INTEGER,closed_at INTEGER,closed_by TEXT,created INTEGER NOT NULL
);
INSERT INTO nook_polls_with_named_mode SELECT * FROM nook_polls;
DROP TABLE nook_polls;
ALTER TABLE nook_polls_with_named_mode RENAME TO nook_polls;
CREATE INDEX nook_polls_conversation ON nook_polls(conversation);
CREATE TRIGGER nook_exit_change_nook_polls_insert AFTER INSERT ON nook_polls BEGIN INSERT INTO nook_exit_changes(conversation,revision) SELECT NEW.conversation,1 WHERE NEW.conversation IS NOT NULL ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; END;
CREATE TRIGGER nook_exit_change_nook_polls_update AFTER UPDATE ON nook_polls BEGIN INSERT INTO nook_exit_changes(conversation,revision) SELECT OLD.conversation,1 WHERE OLD.conversation IS NOT NULL ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; INSERT INTO nook_exit_changes(conversation,revision) SELECT NEW.conversation,1 WHERE NEW.conversation IS NOT NULL ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; END;
CREATE TRIGGER nook_exit_change_nook_polls_delete AFTER DELETE ON nook_polls BEGIN INSERT INTO nook_exit_changes(conversation,revision) SELECT OLD.conversation,1 WHERE OLD.conversation IS NOT NULL ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; END;

-- Pick up polls whose message moved when a group DM became a private channel.
UPDATE nook_polls SET conversation=(SELECT m.conversation FROM nook_messages m WHERE m.id=nook_polls.message)
WHERE EXISTS(SELECT 1 FROM nook_messages m WHERE m.id=nook_polls.message AND m.conversation<>nook_polls.conversation);
UPDATE nook_poll_votes SET conversation=(SELECT p.conversation FROM nook_polls p WHERE p.message=nook_poll_votes.message)
WHERE EXISTS(SELECT 1 FROM nook_polls p WHERE p.message=nook_poll_votes.message AND p.conversation<>nook_poll_votes.conversation);

-- Named ballots are portable. Anonymous ballots still use the excluded sealed table.
CREATE TABLE nook_poll_named_votes(
 message TEXT NOT NULL,voter TEXT NOT NULL,
 choices TEXT NOT NULL CHECK(json_valid(choices) AND json_type(choices)='array' AND json_array_length(choices) BETWEEN 1 AND 20),
 created INTEGER NOT NULL,PRIMARY KEY(message,voter)
);
CREATE INDEX nook_poll_named_votes_user ON nook_poll_named_votes(voter);

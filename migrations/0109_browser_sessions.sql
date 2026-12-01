-- Record coarse browser details separately from the Base credential schema.
CREATE TABLE nook_browser_sessions (
 session TEXT PRIMARY KEY REFERENCES oa_sessions(id) ON DELETE CASCADE,
 browser TEXT NOT NULL,
 os TEXT NOT NULL,
 location TEXT,
 last_seen INTEGER NOT NULL
);

CREATE TRIGGER nook_browser_session_revoke AFTER UPDATE OF revoked_at ON oa_sessions
WHEN NEW.revoked_at IS NOT NULL AND OLD.revoked_at IS NULL BEGIN
 DELETE FROM nook_browser_sessions WHERE session=NEW.id;
END;

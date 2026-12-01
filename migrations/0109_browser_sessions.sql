-- Record coarse browser details separately from the Base credential schema.
CREATE TABLE nook_browser_sessions (
 session TEXT PRIMARY KEY REFERENCES oa_sessions(id) ON DELETE CASCADE,
 browser TEXT NOT NULL,
 os TEXT NOT NULL,
 location TEXT,
 last_seen INTEGER NOT NULL
);

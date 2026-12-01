CREATE TABLE nook_link_preview_dismissals (
 message TEXT PRIMARY KEY REFERENCES nook_messages(id) ON DELETE CASCADE
);

CREATE TABLE nook_link_preview_cache (
 message TEXT PRIMARY KEY REFERENCES nook_messages(id) ON DELETE CASCADE,
 version INTEGER NOT NULL,
 expires INTEGER NOT NULL,
 metadata TEXT
);
CREATE INDEX nook_link_preview_cache_expiry ON nook_link_preview_cache(expires);

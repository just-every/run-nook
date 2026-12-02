-- One reviewed move-in per source tenant. A retry must not re-admit a
-- revoked identity or publish old history to a different roster.
CREATE TABLE nook_teams_move_in (
 tenant TEXT PRIMARY KEY,
 archive_digest TEXT NOT NULL CHECK(length(archive_digest)=64),
 roster_digest TEXT NOT NULL CHECK(length(roster_digest)=64),
 capture_digest TEXT NOT NULL CHECK(length(capture_digest)=64)
);

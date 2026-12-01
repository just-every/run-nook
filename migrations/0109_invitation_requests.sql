CREATE TABLE nook_invitation_requests (
 id TEXT PRIMARY KEY,
 requested_by TEXT NOT NULL,
 email TEXT NOT NULL,
 name TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','approved','declined')),
 plan TEXT,
 started_at INTEGER,
 CHECK((state IN ('sending','approved')) = (plan IS NOT NULL AND started_at IS NOT NULL))
);
CREATE INDEX nook_invitation_requests_requester ON nook_invitation_requests(requested_by);
CREATE INDEX nook_invitation_requests_queue ON nook_invitation_requests(state);
CREATE UNIQUE INDEX nook_invitation_requests_open ON nook_invitation_requests(requested_by,email)
 WHERE state IN ('pending','sending');

CREATE TABLE nook_invitation_requests (
 id TEXT PRIMARY KEY,
 requested_by TEXT NOT NULL,
 email TEXT NOT NULL,
 name TEXT NOT NULL,
 state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','approved','declined','cancelled')),
 plan TEXT UNIQUE,
 started_at INTEGER,
 CHECK((state IN ('sending','approved')) = (plan IS NOT NULL)),
 CHECK((plan IS NULL) = (started_at IS NULL))
);
CREATE INDEX nook_invitation_requests_requester ON nook_invitation_requests(requested_by);
CREATE INDEX nook_invitation_requests_queue ON nook_invitation_requests(state);
CREATE UNIQUE INDEX nook_invitation_requests_open ON nook_invitation_requests(requested_by,email)
 WHERE state IN ('pending','sending');

-- If a reviewer disconnects, ordinary mailbox confirmation or cancellation
-- still settles the in-flight request as part of the existing auth transaction.
CREATE TRIGGER nook_invitation_request_settle AFTER UPDATE OF state ON nook_invite_plans
WHEN NEW.state IN ('accepted','cancelled') BEGIN
 UPDATE nook_invitation_requests
 SET state=CASE NEW.state WHEN 'accepted' THEN 'approved' ELSE 'cancelled' END,
  plan=CASE NEW.state WHEN 'accepted' THEN plan END,
  started_at=CASE NEW.state WHEN 'accepted' THEN started_at END
 WHERE plan=NEW.id AND state='sending';
END;

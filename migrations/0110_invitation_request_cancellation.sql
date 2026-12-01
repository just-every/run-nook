DROP TRIGGER nook_invitation_request_settle;

CREATE TRIGGER nook_invitation_request_settle AFTER UPDATE OF state ON nook_invite_plans
WHEN OLD.state='prepared' AND NEW.state IN ('accepted','cancelled') BEGIN
 UPDATE nook_invitation_requests
 SET state=CASE NEW.state WHEN 'accepted' THEN 'approved' ELSE 'cancelled' END,
  plan=CASE NEW.state WHEN 'accepted' THEN plan END,
  started_at=CASE NEW.state WHEN 'accepted' THEN started_at END
 WHERE plan=NEW.id AND (state='sending' OR (state='approved' AND NEW.state='cancelled'));
END;

-- Reconcile approvals cancelled before this trigger covered their state.
UPDATE nook_invitation_requests SET state='cancelled',plan=NULL,started_at=NULL
WHERE state='approved' AND EXISTS(SELECT 1 FROM nook_invite_plans p WHERE p.id=plan AND p.state='cancelled');

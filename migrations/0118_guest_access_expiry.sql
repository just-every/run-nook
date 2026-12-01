-- Guest deadlines are absolute UTC milliseconds. Existing invitations and
-- admissions keep their unrestricted lifetime with NULL.
ALTER TABLE nook_invite_plans ADD COLUMN guest_expires_at INTEGER CHECK(guest_expires_at IS NULL OR (mode='guest' AND typeof(guest_expires_at)='integer' AND guest_expires_at>0));
ALTER TABLE nook_access ADD COLUMN guest_expires_at INTEGER CHECK(guest_expires_at IS NULL OR (mode='guest' AND typeof(guest_expires_at)='integer' AND guest_expires_at>0));

CREATE TRIGGER nook_plan_expiry_immutable BEFORE UPDATE OF guest_expires_at ON nook_invite_plans
BEGIN SELECT RAISE(ABORT,'invitation_scope_immutable'); END;

-- Base can only confirm the link if its source-token session was inserted.
-- Ignore an expired guest plan as an unusable link, so no session or grants
-- are created, and the ordinary confirmation door returns invalid_or_expired.
CREATE TRIGGER nook_expired_guest_invitation BEFORE INSERT ON oa_sessions
WHEN EXISTS(
 SELECT 1 FROM oa_tokens t
 JOIN oa_operators o ON o.id=t.operator_id
 JOIN nook_invite_plans p ON p.email=o.email AND p.role=o.role
  AND p.issuer=t.issuer_id AND p.issuer_version=t.issuer_version
  AND p.state='prepared' AND p.prepared_at<=t.created_at
 WHERE t.id=NEW.source_token_id AND t.kind='invite' AND o.id=NEW.operator_id AND o.status='invited'
  AND p.guest_expires_at<=CAST(unixepoch('subsec')*1000 AS INTEGER)
)
BEGIN SELECT RAISE(IGNORE); END;

DROP TRIGGER nook_bootstrap_access;
CREATE TRIGGER nook_bootstrap_access AFTER INSERT ON oa_operators
WHEN NEW.status='active' AND NEW.role='owner' AND EXISTS(SELECT 1 FROM oa_bootstrap WHERE claim_id=NEW.id)
BEGIN
 INSERT OR IGNORE INTO nook_actors VALUES(NEW.id,NEW.display_name,NEW.email,NEW.role,1);
 INSERT INTO nook_access(user,mode,active,generation) VALUES(NEW.id,'member',1,1);
END;

DROP TRIGGER nook_invite_grant;
CREATE TRIGGER nook_invite_grant AFTER UPDATE OF status ON oa_operators WHEN OLD.status='invited' AND NEW.status='active'
BEGIN
 INSERT INTO nook_actors VALUES(NEW.id,NEW.display_name,NEW.email,NEW.role,1) ON CONFLICT(id) DO UPDATE SET name=excluded.name,email=excluded.email,role=excluded.role,active=1;
 INSERT INTO nook_access(user,mode,active,generation,guest_expires_at) SELECT NEW.id,p.mode,1,p.generation,p.guest_expires_at FROM oa_sessions s JOIN oa_tokens t ON t.id=s.source_token_id AND t.kind='invite' AND t.operator_id=s.operator_id JOIN nook_invite_plans p ON p.email=NEW.email AND p.role=NEW.role AND p.issuer=t.issuer_id AND p.issuer_version=t.issuer_version AND p.state='prepared' AND p.prepared_at<=t.created_at WHERE s.operator_id=NEW.id AND s.operator_version=OLD.version+1 ON CONFLICT(user) DO UPDATE SET mode=excluded.mode,active=1,generation=excluded.generation,guest_expires_at=excluded.guest_expires_at;
 INSERT INTO nook_guest_grants SELECT NEW.id,j.value FROM oa_sessions s JOIN oa_tokens t ON t.id=s.source_token_id AND t.kind='invite' AND t.operator_id=s.operator_id JOIN nook_invite_plans p ON p.email=NEW.email AND p.role=NEW.role AND p.issuer=t.issuer_id AND p.issuer_version=t.issuer_version AND p.state='prepared' AND p.prepared_at<=t.created_at,json_each(p.scopes) j WHERE s.operator_id=NEW.id AND s.operator_version=OLD.version+1 AND p.mode='guest';
 INSERT INTO nook_members SELECT j.value,NEW.id FROM oa_sessions s JOIN oa_tokens t ON t.id=s.source_token_id AND t.kind='invite' AND t.operator_id=s.operator_id JOIN nook_invite_plans p ON p.email=NEW.email AND p.role=NEW.role AND p.issuer=t.issuer_id AND p.issuer_version=t.issuer_version AND p.state='prepared' AND p.prepared_at<=t.created_at,json_each(p.scopes) j WHERE s.operator_id=NEW.id AND s.operator_version=OLD.version+1;
 UPDATE nook_invite_plans SET state='accepted' WHERE id IN (SELECT p.id FROM oa_sessions s JOIN oa_tokens t ON t.id=s.source_token_id AND t.kind='invite' AND t.operator_id=s.operator_id JOIN nook_invite_plans p ON p.email=NEW.email AND p.role=NEW.role AND p.issuer=t.issuer_id AND p.issuer_version=t.issuer_version AND p.state='prepared' AND p.prepared_at<=t.created_at WHERE s.operator_id=NEW.id AND s.operator_version=OLD.version+1);
END;

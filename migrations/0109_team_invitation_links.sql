-- Shareable links are workspace credentials. The URL proof is derived from the
-- installation secret and the ID, which can be recorded in the audit log.
CREATE TABLE nook_invitation_links (
 id TEXT PRIMARY KEY,
 creator TEXT REFERENCES oa_operators(id) ON DELETE SET NULL,
 creator_version INTEGER NOT NULL,
 created_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL CHECK(expires_at>created_at AND expires_at<=created_at+2592000000),
 use_limit INTEGER NOT NULL CHECK(use_limit BETWEEN 1 AND 400),
 uses INTEGER NOT NULL DEFAULT 0 CHECK(uses BETWEEN 0 AND use_limit),
 revoked_at INTEGER
);
CREATE TABLE nook_invitation_link_pending (
 operator_id TEXT PRIMARY KEY REFERENCES oa_operators(id) ON DELETE CASCADE,
 link_id TEXT NOT NULL REFERENCES nook_invitation_links(id),
 -- Keep the admission fence even if Base prunes the associated email token.
 token_id TEXT NOT NULL UNIQUE
);
-- Base creates a mirror even for an invited operator. A public request has no
-- durable product identity until mailbox confirmation provisions it.
CREATE TRIGGER nook_invitation_link_pending_actor AFTER INSERT ON nook_invitation_link_pending
WHEN EXISTS(SELECT 1 FROM oa_operators WHERE id=NEW.operator_id AND status='invited')
BEGIN
 DELETE FROM nook_actors WHERE id=NEW.operator_id AND active=0
  AND NOT EXISTS(SELECT 1 FROM nook_access WHERE user=NEW.operator_id);
END;
CREATE VIEW nook_live_invitation_links AS
 SELECT l.* FROM nook_invitation_links l
 JOIN oa_operators o ON o.id=l.creator AND o.version=l.creator_version
 JOIN nook_access a ON a.user=o.id AND a.active=1 AND a.mode='member'
 WHERE o.status='active' AND o.role='owner' AND l.revoked_at IS NULL
 AND l.expires_at>CAST(unixepoch('subsec')*1000 AS INTEGER) AND l.uses<l.use_limit
 AND (SELECT authority FROM nook_storage WHERE id=1)='normalized';

-- Base inserts the mailbox-backed native session before changing the account
-- status. Check the share again inside that same D1 transaction. A replaced
-- token, provider sign-in, expiry, exhaustion or revocation rolls it all back.
CREATE TRIGGER nook_invitation_link_confirm BEFORE UPDATE OF status ON oa_operators
WHEN OLD.status='invited' AND NEW.status='active'
 AND EXISTS(SELECT 1 FROM nook_invitation_link_pending WHERE operator_id=NEW.id)
BEGIN
 SELECT CASE WHEN NEW.role<>'member' OR NOT EXISTS(
  SELECT 1 FROM nook_invitation_link_pending p
  JOIN nook_live_invitation_links l ON l.id=p.link_id
  JOIN oa_sessions s ON s.source_token_id=p.token_id AND s.operator_id=p.operator_id
  JOIN oa_tokens t ON t.id=p.token_id AND t.kind='invite' AND t.operator_id=p.operator_id
  WHERE p.operator_id=NEW.id AND s.kind='native' AND s.operator_version=OLD.version+1
  AND t.issuer_id=l.creator AND t.issuer_version=l.creator_version
  AND NOT EXISTS(SELECT 1 FROM oa_domain_rules WHERE domain=substr(NEW.email,instr(NEW.email,'@')+1))
  AND NOT EXISTS(SELECT 1 FROM nook_invite_plans WHERE email=NEW.email AND state='prepared')
 ) THEN RAISE(ABORT,'nook_invitation_link_unavailable') END;
END;
CREATE TRIGGER nook_invitation_link_admit AFTER UPDATE OF status ON oa_operators
WHEN OLD.status='invited' AND NEW.status='active'
 AND EXISTS(SELECT 1 FROM nook_invitation_link_pending WHERE operator_id=NEW.id)
BEGIN
 INSERT OR IGNORE INTO nook_actors VALUES(NEW.id,NEW.display_name,NEW.email,'member',1);
 -- This produces Base's ordinary pending default-channel admission for first entry.
 INSERT INTO nook_access(user,mode,active,generation) VALUES(NEW.id,'member',1,1);
 UPDATE nook_invitation_links SET uses=uses+1
 WHERE id=(SELECT link_id FROM nook_invitation_link_pending WHERE operator_id=NEW.id);
 INSERT INTO nook_audit
 SELECT 'invitation-link:'||p.link_id||':use:'||l.uses,NEW.id,'nook_invitation_links',
  CAST(unixepoch('subsec')*1000 AS INTEGER),'invitation-link.used','workspace',l.uses,
  'Invitation link '||p.link_id,'confirmed',1
 FROM nook_invitation_link_pending p JOIN nook_invitation_links l ON l.id=p.link_id
 WHERE p.operator_id=NEW.id;
 DELETE FROM nook_invitation_link_pending WHERE operator_id=NEW.id;
END;
-- An explicit Team cancellation retires the pending account's email proof via
-- Base's version fence and lets an owner issue a separate addressed invitation.
CREATE TRIGGER nook_invitation_link_cancel AFTER UPDATE OF status ON oa_operators
WHEN OLD.status='invited' AND NEW.status='inactive'
BEGIN
 DELETE FROM nook_invitation_link_pending WHERE operator_id=NEW.id;
END;

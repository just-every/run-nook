CREATE TABLE nook_channel_retention(
 conversation TEXT PRIMARY KEY REFERENCES nook_conversations(id) ON DELETE CASCADE,
 days INTEGER CHECK(days IS NULL OR (typeof(days)='integer' AND days BETWEEN 1 AND 3650)),
 version INTEGER NOT NULL CHECK(version>0)
);
CREATE INDEX nook_message_retention_age ON nook_messages(conversation,created,id) WHERE deleted=0;
CREATE INDEX nook_retained_message_age ON nook_erased_messages(conversation,created,id);

-- The optional former-member body policy still leaves readable native messages.
-- Structural tombstones without a retained body and imported history are absent.
CREATE VIEW nook_retention_messages AS
 SELECT id,conversation,created,version,body,0 AS retained FROM nook_messages WHERE deleted=0
 UNION ALL
 SELECT m.id,m.conversation,m.created,m.version,b.body,1 FROM nook_erased_messages m
 JOIN nook_retained_message_bodies b ON b.id=m.id;

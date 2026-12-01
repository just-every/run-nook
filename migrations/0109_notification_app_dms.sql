-- Keep the existing channel approval and its native app actor as the app identity.
ALTER TABLE nook_notification_capabilities ADD COLUMN dm_publisher TEXT;

CREATE TABLE nook_notification_dms (
 conversation TEXT PRIMARY KEY,
 app TEXT NOT NULL,
 user TEXT NOT NULL,
 publisher TEXT NOT NULL,
 blocked INTEGER NOT NULL DEFAULT 0 CHECK(blocked IN (0,1)),
 UNIQUE(app,user)
);
CREATE INDEX nook_notification_dms_user ON nook_notification_dms(user);

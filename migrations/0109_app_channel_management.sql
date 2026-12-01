ALTER TABLE nook_notification_capabilities
 ADD COLUMN manage_channels INTEGER NOT NULL DEFAULT 0 CHECK(manage_channels IN (0,1));

-- New channels are in scope only for the approval that created them.
CREATE TABLE nook_notification_managed_channels(
 app TEXT NOT NULL, conversation TEXT NOT NULL, PRIMARY KEY(app,conversation)
);
CREATE TRIGGER nook_notification_managed_channels_exit AFTER DELETE ON nook_notification_capabilities BEGIN
 DELETE FROM nook_notification_managed_channels WHERE app=OLD.app;
END;

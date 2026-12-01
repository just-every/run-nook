-- A command and its outbound-only signing secret belong to one approval.
CREATE TABLE nook_app_commands (
 app TEXT NOT NULL REFERENCES nook_notification_apps(id) ON DELETE CASCADE,
 conversation TEXT NOT NULL, name TEXT NOT NULL, endpoint TEXT NOT NULL, signing TEXT NOT NULL,
 PRIMARY KEY(conversation,name)
);
CREATE INDEX nook_app_commands_approval ON nook_app_commands(app);
CREATE TRIGGER nook_app_commands_exit AFTER UPDATE OF state,creator ON nook_notification_apps
 WHEN NEW.state <> 'active' OR NEW.creator IS NULL BEGIN
 DELETE FROM nook_app_commands WHERE app=NEW.id;
END;

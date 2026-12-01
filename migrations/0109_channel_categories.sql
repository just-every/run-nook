CREATE TABLE nook_channel_categories(
 conversation TEXT PRIMARY KEY REFERENCES nook_conversations(id) ON DELETE CASCADE,
 category TEXT NOT NULL CHECK(length(category) BETWEEN 1 AND 64 AND category=trim(category))
);
CREATE TRIGGER nook_exit_category_insert AFTER INSERT ON nook_channel_categories
BEGIN INSERT INTO nook_exit_changes VALUES(NEW.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; END;
CREATE TRIGGER nook_exit_category_update AFTER UPDATE ON nook_channel_categories
BEGIN INSERT INTO nook_exit_changes VALUES(NEW.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; END;
CREATE TRIGGER nook_exit_category_delete AFTER DELETE ON nook_channel_categories
BEGIN INSERT INTO nook_exit_changes VALUES(OLD.conversation,1) ON CONFLICT(conversation) DO UPDATE SET revision=revision+1; END;

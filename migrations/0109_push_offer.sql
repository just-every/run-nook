ALTER TABLE nook_notify_preferences ADD COLUMN push_offer_seen INTEGER NOT NULL DEFAULT 1 CHECK(push_offer_seen IN (0,1));

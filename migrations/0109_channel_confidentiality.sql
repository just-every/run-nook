CREATE TABLE nook_confidential_channels(
 conversation TEXT PRIMARY KEY REFERENCES nook_conversations(id) ON DELETE CASCADE
);

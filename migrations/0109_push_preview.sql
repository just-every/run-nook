ALTER TABLE nook_push_devices ADD COLUMN preview TEXT NOT NULL DEFAULT 'full'
 CHECK(preview IN ('full','sender','generic'));

-- Existing subscriptions were enabled with text-free previews.
UPDATE nook_push_devices SET preview='sender';

CREATE TABLE nook_push_preview_policy(
 id INTEGER PRIMARY KEY CHECK(id=1),
 dm TEXT NOT NULL DEFAULT 'full' CHECK(dm IN ('full','sender','generic')),
 private TEXT NOT NULL DEFAULT 'full' CHECK(private IN ('full','sender','generic'))
);

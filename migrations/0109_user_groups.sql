CREATE TABLE nook_user_groups(
 handle TEXT PRIMARY KEY CHECK(length(handle) BETWEEN 1 AND 32 AND handle GLOB '[a-z]*' AND handle NOT GLOB '*[^a-z0-9-]*' AND substr(handle,-1)<>'-' AND handle NOT IN ('channel','here','everyone'))
);

CREATE TABLE nook_user_group_members(
 handle TEXT NOT NULL REFERENCES nook_user_groups(handle),
 user TEXT NOT NULL REFERENCES nook_actors(id),
 PRIMARY KEY(handle,user)
);
CREATE INDEX nook_user_group_members_by_user ON nook_user_group_members(user,handle);

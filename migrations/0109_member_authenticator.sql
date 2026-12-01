CREATE TABLE nook_member_factor_policy (
 id INTEGER PRIMARY KEY CHECK(id=1),
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 version INTEGER NOT NULL
);
INSERT INTO nook_member_factor_policy VALUES(1,0,1);

CREATE TABLE oa_nook_totp (
 operator_id TEXT PRIMARY KEY REFERENCES oa_operators(id) ON DELETE CASCADE,
 sealed_key TEXT NOT NULL,
 last_step INTEGER NOT NULL
);

CREATE TABLE oa_nook_totp_sessions (
 session_id TEXT PRIMARY KEY REFERENCES oa_sessions(id) ON DELETE CASCADE,
 policy_version INTEGER NOT NULL
);

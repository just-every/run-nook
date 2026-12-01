CREATE TABLE nook_reaction_workflows(
 conversation TEXT PRIMARY KEY REFERENCES nook_conversations(id),
 version INTEGER NOT NULL CHECK(version>0),
 state TEXT NOT NULL CHECK(state IN ('published','paused')),
 emoji TEXT NOT NULL CHECK(emoji IN ('👍','❤️','🎉','👀','✅','🙌')),
 owner TEXT,
 assignee TEXT,
 body TEXT NOT NULL,
 CHECK(state='paused' OR (owner IS NOT NULL AND assignee IS NOT NULL AND length(body)>0))
);
CREATE INDEX nook_reaction_workflow_state ON nook_reaction_workflows(state);

CREATE TABLE nook_reaction_workflow_runs(
 conversation TEXT NOT NULL REFERENCES nook_reaction_workflows(conversation),
 source TEXT NOT NULL,
 version INTEGER NOT NULL CHECK(version>0),
 due INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('pending','requested','stopped','failed')),
 outcome TEXT,
 reason TEXT,
 CHECK((state='requested')=(outcome IS NOT NULL)),
 CHECK((state IN ('stopped','failed'))=(reason IS NOT NULL)),
 PRIMARY KEY(conversation,source)
);
CREATE INDEX nook_reaction_workflow_due ON nook_reaction_workflow_runs(due,conversation,source) WHERE state='pending';
CREATE INDEX nook_reaction_workflow_history ON nook_reaction_workflow_runs(conversation,due DESC,source);

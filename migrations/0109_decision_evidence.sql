CREATE TABLE nook_decision_evidence (
 outcome TEXT PRIMARY KEY REFERENCES nook_outcomes(id) ON DELETE CASCADE,
 note TEXT NOT NULL REFERENCES nook_notes(id),
 UNIQUE(outcome,note)
);
CREATE INDEX nook_decision_evidence_note ON nook_decision_evidence(note,outcome);

CREATE TABLE nook_decision_reviews (
 id TEXT PRIMARY KEY,
 outcome TEXT NOT NULL,
 note TEXT NOT NULL,
 note_version INTEGER NOT NULL CHECK(note_version>1),
 user TEXT NOT NULL,
 conversation TEXT NOT NULL REFERENCES nook_conversations(id),
 event_seq INTEGER NOT NULL,
 state TEXT NOT NULL CHECK(state IN ('open','snoozed','done')),
 snooze_until INTEGER,
 created TEXT NOT NULL,
 CHECK((state='snoozed')=(snooze_until IS NOT NULL)),
 UNIQUE(outcome,note,note_version),
 FOREIGN KEY(outcome,note) REFERENCES nook_decision_evidence(outcome,note) ON DELETE CASCADE,
 FOREIGN KEY(note,note_version) REFERENCES nook_note_versions(note,version)
);
CREATE INDEX nook_decision_reviews_inbox ON nook_decision_reviews(user,conversation,state,id);
CREATE INDEX nook_decision_reviews_deadline ON nook_decision_reviews(user,conversation,state,snooze_until);

-- Reviews share Attention triage without imposing the legacy one-item-per-
-- recipient-per-event rule on a note linked from several of their decisions.
CREATE VIEW nook_attention_items AS
 SELECT id,user,conversation,event_seq,message,outcome,reason,state,snooze_until,created FROM nook_attention
 UNION ALL
 SELECT id,user,conversation,event_seq,NULL,outcome,'decision-review',state,snooze_until,created FROM nook_decision_reviews;

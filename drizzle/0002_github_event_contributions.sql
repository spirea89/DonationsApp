CREATE TABLE repository_contributions (
 id TEXT PRIMARY KEY,
 event_id TEXT NOT NULL,
 amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX repository_contributions_event_idx ON repository_contributions(event_id);

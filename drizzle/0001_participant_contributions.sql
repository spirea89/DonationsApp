ALTER TABLE events ADD COLUMN options_revision INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE event_options (
 event_id TEXT NOT NULL REFERENCES events(id),
 amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
 qr TEXT NOT NULL,
 PRIMARY KEY (event_id, amount_cents)
);
--> statement-breakpoint
CREATE TABLE contributions (
 id TEXT PRIMARY KEY,
 event_id TEXT NOT NULL REFERENCES events(id),
 amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX contributions_event_idx ON contributions(event_id);

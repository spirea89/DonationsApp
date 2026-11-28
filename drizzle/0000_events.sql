CREATE TABLE events (
 id TEXT PRIMARY KEY,
 title TEXT NOT NULL,
 description TEXT NOT NULL,
 date TEXT NOT NULL,
 target_cents INTEGER NOT NULL CHECK (target_cents > 0),
 reference TEXT NOT NULL UNIQUE,
 recipient TEXT NOT NULL,
 iban TEXT NOT NULL,
 qr TEXT NOT NULL,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE TABLE donations (
 id TEXT PRIMARY KEY,
 event_id TEXT NOT NULL REFERENCES events(id),
 amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
 transaction_ref TEXT NOT NULL UNIQUE,
 created_at TEXT NOT NULL
);
--> statement-breakpoint
CREATE INDEX donations_event_idx ON donations(event_id);

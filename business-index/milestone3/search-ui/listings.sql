CREATE TABLE IF NOT EXISTS listing_state (
 business_id TEXT PRIMARY KEY NOT NULL,
 claim_status TEXT NOT NULL DEFAULT 'unclaimed'
   CHECK(claim_status IN ('unclaimed','pending','approved','rejected')),
 claimed_by_name TEXT,
 claimed_by_email TEXT,
 claimed_by_phone TEXT,
 phone TEXT,
 claimed_at TEXT,
 proof TEXT,
 owner_token TEXT,
 is_featured INTEGER NOT NULL DEFAULT 0 CHECK(is_featured IN (0,1)),
 featured_until TEXT CHECK(featured_until IS NULL OR
   (length(featured_until)=10 AND date(featured_until,'+0 days') IS featured_until)),
 last_verified TEXT,
 last_updated TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 is_locally_owned INTEGER NOT NULL DEFAULT 0 CHECK(is_locally_owned IN (0,1)),
 is_veteran_owned INTEGER NOT NULL DEFAULT 0 CHECK(is_veteran_owned IN (0,1)),
 is_equine INTEGER NOT NULL DEFAULT 0 CHECK(is_equine IN (0,1)),
 is_family_owned INTEGER NOT NULL DEFAULT 0 CHECK(is_family_owned IN (0,1)),
 hours TEXT,
 website TEXT,
 short_description TEXT,
 services TEXT,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 CHECK(is_featured=1 OR featured_until IS NULL),
 CHECK(claim_status<>'approved' OR claimed_by_email IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS listing_claims ON listing_state(claim_status,business_id);
CREATE INDEX IF NOT EXISTS listing_promotions ON listing_state(is_featured,featured_until);
CREATE INDEX IF NOT EXISTS listing_owners ON listing_state(owner_token);
CREATE INDEX IF NOT EXISTS listing_updates ON listing_state(last_updated);
CREATE TABLE IF NOT EXISTS leads (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 business_id TEXT NOT NULL,
 name TEXT NOT NULL,
 email TEXT NOT NULL,
 phone TEXT,
 message TEXT NOT NULL,
 created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
 status TEXT NOT NULL DEFAULT 'new'
);
CREATE INDEX IF NOT EXISTS leads_business ON leads(business_id,created_at);
CREATE TRIGGER IF NOT EXISTS listing_revision AFTER UPDATE ON listing_state
WHEN NEW.revision=OLD.revision BEGIN
 UPDATE listing_state SET revision=OLD.revision+1 WHERE business_id=NEW.business_id;
END;
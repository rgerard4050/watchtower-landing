-- Proposed additive contact verification schema; no production application without separate approval.
CREATE TABLE IF NOT EXISTS listing_contact_authorizations (
 business_id TEXT PRIMARY KEY,
 contact_hash TEXT NOT NULL,
 receipt TEXT NOT NULL UNIQUE,
 expires_at INTEGER NOT NULL,
 revoked_at INTEGER
);
CREATE TABLE IF NOT EXISTS listing_contact_challenges (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL,
 contact_hash TEXT NOT NULL,
 authority_receipt TEXT NOT NULL,
 secret_hash TEXT NOT NULL,
 expires_at INTEGER NOT NULL,
 sent_at INTEGER,
 consumed_at INTEGER,
 consumed_receipt TEXT UNIQUE,
 attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5),
 CHECK((consumed_at IS NULL AND consumed_receipt IS NULL) OR (consumed_at IS NOT NULL AND consumed_receipt IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS listing_contact_challenges_active ON listing_contact_challenges(business_id,expires_at);
CREATE INDEX IF NOT EXISTS listing_contact_challenges_expiry ON listing_contact_challenges(expires_at);

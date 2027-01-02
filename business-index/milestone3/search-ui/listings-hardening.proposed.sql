-- Proposed additive D1 migration. Apply to isolated staging only after separate approval.
CREATE TABLE IF NOT EXISTS listing_claim_history (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL,
 event TEXT NOT NULL CHECK(event IN ('submitted','approved','rejected','rotated','revoked')),
 evidence TEXT NOT NULL,
 created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS listing_claim_history_business ON listing_claim_history(business_id,created_at);
CREATE TABLE IF NOT EXISTS listing_owner_credentials (
 business_id TEXT PRIMARY KEY,
 token_hash TEXT NOT NULL UNIQUE,
 expires_at INTEGER NOT NULL,
 revoked_at TEXT
);
CREATE TABLE IF NOT EXISTS listing_edit_requests (
 id TEXT PRIMARY KEY,
 business_id TEXT NOT NULL,
 base_revision INTEGER NOT NULL,
 proposed_json TEXT NOT NULL,
 before_json TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','approved','rejected','rolled_back')),
 created_at TEXT NOT NULL,
 decided_at TEXT,
 evidence TEXT,
 applied_revision INTEGER,
 owner_consent INTEGER NOT NULL DEFAULT 0 CHECK(owner_consent IN (0,1)),
 rights_verified INTEGER NOT NULL DEFAULT 0 CHECK(rights_verified IN (0,1))
);
CREATE UNIQUE INDEX IF NOT EXISTS listing_edit_one_pending ON listing_edit_requests(business_id) WHERE status='pending';
CREATE INDEX IF NOT EXISTS listing_edit_public_receipts ON listing_edit_requests(business_id,status,owner_consent,rights_verified);
CREATE TABLE IF NOT EXISTS listing_request_limits (
 action TEXT NOT NULL,
 actor_hash TEXT NOT NULL,
 day TEXT NOT NULL,
 count INTEGER NOT NULL,
 PRIMARY KEY(action,actor_hash,day)
);
-- Retire all legacy plaintext credentials without removing approval or historical listing evidence.
UPDATE listing_state SET owner_token=NULL WHERE owner_token IS NOT NULL;

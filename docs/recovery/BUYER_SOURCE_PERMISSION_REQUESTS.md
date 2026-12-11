# Buyer source permission requests

No automated buyer-feed collection or schedule is enabled.

## Boardsort

Send to Boardsort's published contact/channel:

> Request: permission for Watchtower to retrieve the Boardsort published electronics payout schedule for internal, nonpayable staging and customer guidance. Please confirm (1) permitted URL/API access, (2) commercial reuse, (3) retrieval cadence, (4) retention, (5) attribution, (6) derivative estimate use, (7) authorized representative and effective date. Watchtower would start inactive and normalize candidates only after written confirmation. No scraping, paid inference or schedule will activate before approval.

Do not ingest until an exact authorization reference is recorded. The existing `BoardSort` source remains disabled because permission is absent.

## CMC, Rockaway and other publishers

Request the same fields and add facility, grades, currency/unit, effective date, access API or export, and redistribution limits. CMC, Rockaway and other sources in the local notes remain disabled pending permission. Public HTML availability or robots.txt is not consent for commercial reuse or routine ingestion.

## Supported feed alternatives

1. **Supplier email:** ask each supplier to issue a weekly/transactional quote to an monitored Watchtower mailbox. Require facility, grade, unit, minimum/maximum weight, currency, effective/expiry, quote reference and authorization. Validate and fingerprint before activation.
2. **Authorized CSV:** request an export with the existing 200-row, 200 KB parser contract. Preserve source reference and authorization reference. Imports create inactive candidates and cannot become active or affect Resident valuations without reviewed Operator activation.
3. **Manual quote:** a one-row evidence-bound quote with scale and specialist clearance.
4. **Supplier portal/API:** use only written API/export terms and exact credential scope. Treat the publisher feed as private input until approved.
5. **Changedetection/Cheerio automation:** retain as tools only after source permission; no self-hosted schedule is activated in this release.

## Permission minimum

A supplier or publisher permission must state:

- exact URL/export/email source;
- permitted retrieval and retention;
- internal/commercial use;
- cadence;
- attribution;
- revocation;
- data minimization;
- security incident contact;
- authorized representative and effective date.

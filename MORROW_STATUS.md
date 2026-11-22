# Morrow Status

## What is live

- The public Morrow founding-pilot sales page and payment-locked intake/demo are deployed at https://morrow-submittal-pilot.vercel.app/.
- Checkout and review fail closed unless payment verification and analysis fulfillment are both configured.
- The read-only wallet card and attribution-only earn API exist in the Morrow app. The earn ledger is a durable local JSON file. Neither has been deployed.

## What is intentionally disabled

- Wallet spending, transfers, swaps, approvals, signing, settlement, and any movement of funds.
- G@ and G2 wallet assets; the local wallet card is limited to ETH, USDC, and WTWR.
- Production Supabase changes and Watchtower Resident/Driver payout or settlement integration.
- Outbound email work during this maintenance pass.

## Wallet address

`0xe0ce5435667eb48ac643fbca061061f00a4df95c`

## Next recommended build

Cross-instance durability on Vercel still needs a later approved store. Local JSON persistence is the current ledger. Keep the wallet strictly read-only.

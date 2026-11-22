# WATCHTOWER

Watchtower is a public-facing recycling network that connects residents, businesses, operators, and dispatch into one simple experience.

## What changed
- Made the landing page the main public entry point.
- Added clear navigation paths for Residents, Businesses, Operators, and Learn.
- Kept the existing scanner, resident, business, dispatch, and operator flows intact.
- Prepared the site structure for Vercel-style deployment with a routing config file and deployment-safe API handlers.
- The canonical Resident scanner uses authenticated analysis, stores material and evidence in a private collection, and separates locking from an explicit, location-verified pickup request. Verified Drivers see only their estimated offer and independently verify pickup.

## Project structure
- index.html — public landing page
- resident.html — resident portal
- business.html — business onboarding
- terminal.html — operator console
- dispatch.html — dispatch view
- scanner.html — authenticated Resident scanner, private collection, lock, and explicit pickup request
- job.html — verified Driver map, bounty claim, and independent pickup verification
- scanner-camera.js — shared camera capture/normalization used in Resident and Driver contexts
- learn.html — educational content
- api/scan.js — resident AI scan endpoint
- api/grade.js — operator grading endpoint

## Deployment notes
- Add your Anthropic API key as a Vercel environment variable named ANTHROPIC_API_KEY.
- Configure `SUPABASE_URL`, `SUPABASE_ANON_KEY` (or `SUPABASE_PUBLISHABLE_KEY`), and `ANALYSIS_SIGNING_SECRET` for authenticated scanner analysis.
- Add your Stripe secret key as STRIPE_SECRET_KEY.
- Add your Stripe price ID as STRIPE_PRICE_ID.
- Optional: override the default success and cancel URLs with STRIPE_SUCCESS_URL and STRIPE_CANCEL_URL.
- Deploy the repository to Vercel with the root folder as the project root.
- The included vercel.json file enables clean URLs and preserves the /api routes.

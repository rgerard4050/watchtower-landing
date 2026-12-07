import {FileText, Wrench, Building2, Database} from 'lucide-react';
export const SERVICE_PACKAGES = [
  {
    sku: 'OAS-SVC-049-AUD',
    name: 'Website Conversion & Technical Audit',
    price: 49,
    sla: '24–48 Hours',
    tagline: 'Focused conversion, mobile UX, TLS/HTTP health, and prioritized fix checklist for one target site.',
    icon: FileText,
    accent: 'cyan',
    scope: [
      'Full public-route HTTP, TLS, canonical metadata, and mobile viewport inspection',
      'Lead-capture path, CTA clarity, and form conversion friction review',
      'Ranked defect & quick-win remediation matrix with exact reproduction notes',
      'Customer-ready audit brief suitable for immediate operator or developer execution'
    ],
    exclusions: [
      'Direct code edits, full page rebuilds, or DNS cutovers (covered under Website Rescue or separate scope)',
      'Unauthenticated access to private admin panels or paid third-party SEO subscriptions',
      'Unverified traffic or revenue guarantees'
    ],
    intakeRequirements: [
      'Target website URL and primary conversion goal (calls, quote form, or bookings)',
      'Any known broken page, form, or mobile display concern',
      'Contact email for written audit delivery'
    ],
    acceptanceCriteria: [
      'Primary landing URL and lead-capture path tested across desktop and 320px mobile viewports',
      'Observed HTTP status, header, and conversion blockers documented with exact evidence',
      'Prioritized fix plan ranked by customer conversion impact and implementation effort',
      'Written audit brief delivered within 48-hour SLA'
    ],
    sampleDeliverable: {
      docId: 'OAS-SAMPLE-AUD-001',
      title: 'Website Conversion & Technical Audit: Example Lead-Path Diagnostic',
      targetSubject: 'Public Service Business Landing & Quote Intake Route',
      preparedDate: '2026-12-06',
      executiveSummary:
        'Illustrative diagnostic brief documenting mobile CTA visibility, form validation clarity, canonical metadata, and TLS/HTTP response hygiene across primary customer entry routes.',
      evidenceRows: [
        {
          check: 'GET / HTTP, TLS & Canonical Metadata',
          before: 'Missing canonical tag and ambiguous above-the-fold CTA',
          after: 'Documented exact header/meta remediation & primary CTA hierarchy'
        },
        {
          check: '320px Mobile Lead Form Flow',
          before: 'Unlabeled validation failure causing silent drop-off',
          after: 'Actionable field-level fix checklist ranked by conversion impact'
        }
      ],
      remediationSnippet: 'Prioritized 3-step fix checklist delivered without mutating live production.',
      verificationVerdict: 'SAMPLE — Illustrative audit report format.'
    }
  },
  {
    sku: 'OAS-SVC-099-WBR',
    name: 'Website Rescue',
    price: 99,
    sla: '24–48 Hours',
    tagline: 'Rapid diagnostics, single-defect configuration or routing repair, and HTTP before/after proof.',
    icon: Wrench,
    accent: 'cyan',
    scope: [
      'Full HTTP, DNS, TLS, console, and deployment protection routing diagnostics',
      'Broken functionality, environment variable, and configuration troubleshooting',
      'One clearly scoped repair delivered via isolated PR, config patch, or DNS update',
      'Customer-ready before-and-after verification report with HTTP trace evidence'
    ],
    exclusions: [
      'Full website redesigns, multi-page UI rebuilds, or net-new feature engineering',
      'Unverified payment gateway spoofing or undocumented third-party plugin licensing fees',
      'Direct unapproved pushes to production without a verified rollback snapshot'
    ],
    intakeRequirements: [
      'Target website URL and exact reproduction steps or error screenshot/URL',
      'Read-only repository, Vercel/hosting config, or DNS diagnostic view (upon quote approval)',
      'Designated technical point of contact for patch sign-off'
    ],
    acceptanceCriteria: [
      'Root cause isolated and documented with reproducible HTTP/DOM/log evidence',
      'Single scoped repair verified functional in staging or approved target branch',
      'Zero regression on primary homepage and navigation routes (HTTP 200 verified)',
      'Before-and-after verification report delivered to customer'
    ],
    sampleDeliverable: {
      docId: 'OAS-SAMPLE-WBR-001',
      title: 'Before-and-After Verification Report: /scanner Vercel SSO Gate & Checkout Fallback Repair',
      targetSubject: 'Ocala Asset Security Staging Route (/scanner & Checkout Trigger)',
      preparedDate: '2026-12-05',
      executiveSummary:
        'Diagnostic audit identified two conversion-blocking defects on linked application routes: (1) Vercel Deployment Protection intercepting public visitors to /scanner with an HTTP 401/307 SSO login wall, and (2) checkout CTA attempting action without a verified live Stripe Payment Link (stripe_live_verified: false). Scoped configuration patch isolated public intake routing and enforced a deterministic Scope Quote -> Manual Invoice fallback.',
      evidenceRows: [
        {
          check: 'GET /scanner Public Visitor Access',
          before: 'HTTP 401 Unauthorized -> Redirect vercel.com/sso-api (Blocked)',
          after: 'HTTP 200 OK -> Public Diagnostic & Intake Surface Rendered'
        },
        {
          check: 'Checkout CTA Safeguard (stripe_live_verified: false)',
          before: 'Dead-end trigger / unverified payment state risk',
          after: 'Deterministic Quote ID + Manual Verified Invoice Workflow Active'
        },
        {
          check: 'Production Root (https://ocalaassetsecurity.com/)',
          before: 'HTTP 200 OK (Baseline)',
          after: 'HTTP 200 OK (Zero production mutation; isolated on feat/commercial-services-staging)'
        }
      ],
      remediationSnippet: `// Scoped Routing & Payment Honesty Guard (feat/commercial-services-staging)
const STRIPE_LIVE_VERIFIED = false; // Honest baseline until Passkey Payment Link verification

export function resolveCheckoutRoute(orderQuote) {
  if (!STRIPE_LIVE_VERIFIED) {
    return {
      mode: 'MANUAL_VERIFIED_INVOICE',
      nextStage: 'Customer Approval',
      notice: 'Automated card capture disabled. Scope quote routed for manual invoice issuance.'
    };
  }
  return { mode: 'STRIPE_PAYMENT_LINK', url: process.env.NEXT_PUBLIC_STRIPE_LINK };
}`,
      verificationVerdict: 'PASSED — All 4 Acceptance Criteria verified in isolated staging build.'
    }
  },
  {
    sku: 'OAS-SVC-149-VBI',
    name: 'Verified Business Intelligence',
    price: 149,
    sla: '24 Hours',
    tagline: 'Primary-source Sunbiz/SOS corporate lineage, DBPR licensing, and commercial counterparty dossier.',
    icon: Building2,
    accent: 'emerald',
    scope: [
      'Corporate registration & shell-entity lineage verification (Florida Sunbiz / Secretary of State)',
      'Professional & contractor licensing verification (Florida DBPR / state boards where applicable)',
      'Website footprint, domain infrastructure, and commercial posture intelligence',
      'Historical observations, county/infrastructure filings, and clickable primary-source citations',
      'Executive customer-ready report strictly separating verified facts from projections'
    ],
    exclusions: [
      'FCRA consumer credit bureau pulls, private bank account lookup, or pretexting',
      'Legal representation, formal title insurance opinions, or statutory audit sign-off',
      'Uncorroborated speculation presented without primary public-record citations'
    ],
    intakeRequirements: [
      'Target legal or DBA business name(s) and operating county/state',
      'Known website domain or project parcel/corridor name',
      'Specific commercial diligence objective (vendor vetting, owner verification, or bid qualification)'
    ],
    acceptanceCriteria: [
      'Corporate registration status, entity numbers, and registered agent verified via official SOS/Sunbiz records',
      'Applicable DBPR or regulatory license status cross-checked and cited',
      'Verified facts explicitly separated from assumptions and commercial projections',
      'Customer-ready intelligence dossier delivered within 24-hour SLA'
    ],
    sampleDeliverable: {
      docId: 'OAS-SAMPLE-VBI-001',
      title: 'Commercial Intelligence Dossier: Stonebridge / Florida Ecopark LLC / Fort Meade DC LLC',
      targetSubject: 'Polk County FL Hyperscale Industrial & Power Campus ($2.6B / 1,200 MW)',
      preparedDate: '2026-12-05',
      executiveSummary:
        'Primary-source corporate and infrastructure diligence covering the multi-entity special-purpose vehicle (SPV) structure behind the proposed $2.6 Billion, 1,200 MW Polk County data center and industrial eco-park development near Fort Meade, Florida, including the critical November 24, 2026 CSX rail-corridor reroute milestone.',
      evidenceRows: [
        {
          check: 'Entity Structure & Sunbiz Cross-Reference',
          before: 'Opaque developer brand reference ("Stonebridge" industrial sponsor)',
          after: 'Mapped SPVs: Florida Ecopark LLC & Fort Meade DC LLC (Active DE/FL filings via corporate registered agent)'
        },
        {
          check: 'Capital & Utility Load Footprint (Polk County Filings)',
          before: 'Unverified trade press mentions',
          after: 'Verified $2.6B projected capex footprint & 1,200 MW power generation/interconnect target across reclaimed phosphate acreage'
        },
        {
          check: 'Logistics & Civil Milestone (Nov 24, 2026)',
          before: 'Unknown site mobilization sequence',
          after: 'Documented Nov 24, 2026 CSX rail-reroute & corridor alignment filing governing heavy substation/transformer civil access'
        }
      ],
      remediationSnippet: `[EPISTEMIC CLASSIFICATION — OAS WATCHTOWER STANDARD]
1. VERIFIED FACTS:
   - Operating SPVs: Florida Ecopark LLC / Fort Meade DC LLC (Polk County parcel & FL corporate registry alignment).
   - Infrastructure Milestone: Nov 24, 2026 CSX rail-reroute & corridor clearance record impacting site civil sequencing.
   - Reported Scale: $2.6B capital scope | 1,200 MW load profile in Polk County municipal/county development filings.
2. COMMERCIAL IMPLICATIONS (FOR MEP / GEOTECH / SECURITY VENDORS):
   - Pre-qualify vendor packets under both SPV legal names rather than parent sponsor alone to avoid lien/submittal rejection.`,
      verificationVerdict: 'VERIFIED — Primary public records cited; facts vs. projections strictly segregated.'
    }
  },
  {
    sku: 'OAS-SVC-299-BAR',
    name: 'Business Automation Repair',
    price: 299,
    sla: '48–72 Hours',
    tagline: 'Webhook, auth-callback, and CRM API integration diagnosis with idempotent repair & runbook.',
    icon: Database,
    accent: 'indigo',
    scope: [
      'End-to-end diagnosis of one broken workflow, webhook listener, or auth/API handoff',
      'API & integration troubleshooting (Supabase, HubSpot CRM, Next.js/Vercel, REST webhooks)',
      'One narrowly scoped automation repair with idempotency and structured error handling',
      'Functional test execution matrix (minimum 3 dry-run payloads) and operator runbook'
    ],
    exclusions: [
      'Full enterprise ERP migrations or net-new multi-tenant SaaS application builds',
      'Third-party paid API tier upgrades or recurring SaaS subscription costs',
      'Destructive bulk deletion on production CRM databases without operator-approved backup'
    ],
    intakeRequirements: [
      'Workflow summary, failing endpoint/webhook URL, and sample error log or HTTP status code',
      'Staging API token or scoped least-privilege integration credentials',
      'Target CRM/database unique-key rule (e.g., Company Domain or Contact Email)'
    ],
    acceptanceCriteria: [
      'Root failure reproduced in isolated staging harness using representative payload',
      'Scoped automation repair passes 3 consecutive idempotent test runs without duplicate records',
      'Environment variable and secret configuration checklist verified',
      'Step-by-step operator maintenance & rollback runbook delivered'
    ],
    sampleDeliverable: {
      docId: 'OAS-SAMPLE-BAR-001',
      title: 'Automation Repair Runbook: Supabase Auth-Callback Redirect & HubSpot Domain Deduplication',
      targetSubject: 'Supabase Auth Redirect + HubSpot v3 Companies Webhook Sync',
      preparedDate: '2026-12-05',
      executiveSummary:
        'Resolved two linked automation failures: (1) Supabase magic-link / OAuth callbacks hardcoded or falling back to http://localhost:3000/auth/callback on deployed environments, and (2) inbound lead webhooks issuing blind POST /crm/v3/objects/companies calls without domain lookup, creating duplicate company records and HTTP 409 retry loops.',
      evidenceRows: [
        {
          check: 'Supabase Email/OAuth Callback Redirect',
          before: 'Redirects external user to http://localhost:3000/auth/callback (ERR_CONNECTION_REFUSED)',
          after: 'Validated NEXT_PUBLIC_SITE_URL allowlist -> Clean session handoff on staging/prod URL'
        },
        {
          check: 'HubSpot Company Sync Idempotency (Same Domain Retry)',
          before: 'Duplicate Company rows created or HTTP 409 Conflict unhandled drop',
          after: 'Search-before-upsert by normalized domain -> PATCH existing ID (0 duplicates across 3 retries)'
        },
        {
          check: 'Malformed Webhook Payload Handling',
          before: 'Unhandled 500 exception causing upstream webhook disablement',
          after: 'Structured 422 validation log + dead-letter capture without crashing worker'
        }
      ],
      remediationSnippet: `// Idempotent HubSpot Company Upsert by Normalized Domain (Node/Next.js Webhook)
async function upsertHubSpotCompanyByDomain(hubspotToken, normalizedDomain, properties) {
  const searchRes = await fetch('https://api.hubapi.com/crm/v3/objects/companies/search', {
    method: 'POST',
    headers: { Authorization: \`Bearer \${hubspotToken}\`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filterGroups: [{ filters: [{ propertyName: 'domain', operator: 'EQ', value: normalizedDomain }] }]
    })
  });
  const { results = [] } = await searchRes.json();
  if (results.length > 0) {
    // Idempotent update of existing company record
    return updateCompany(hubspotToken, results[0].id, properties);
  }
  return createCompany(hubspotToken, { ...properties, domain: normalizedDomain });
}`,
      verificationVerdict: 'PASSED — 4/4 staging webhook & auth callback test cases verified idempotent.'
    }
  }
];

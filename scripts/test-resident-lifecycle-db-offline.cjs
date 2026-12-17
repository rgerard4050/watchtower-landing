'use strict';

const { readFileSync } = require('node:fs');
const path = require('node:path');

if (!process.env.WATCHTOWER_PGLITE) throw new Error('Set WATCHTOWER_PGLITE to the local PGlite package directory.');
const { PGlite } = require(process.env.WATCHTOWER_PGLITE);
const root = path.resolve(__dirname, '..');
const migrations = [
  '20260728110000_jobs_core',
  '20260728110100_jobs_rpc',
  '20260728110200_jobs_rpc_revoke_default_grants',
  '20260728110400_jobs_events_trigger_fix',
  '20260805070355_resident_collections',
  '20260805070909_resident_collections_hardening',
  '20260809191836_driver_pickup_evidence',
  '20260828103952_canonical_resident_scanner_v1',
  '20260828132440_canonical_resident_scanner_v1_explicit_grants',
  '20261125115814_resident_scanner_release',
  '20261126201801_resident_collection_history',
  '20261127045818_resident_unvalued_assets',
  '20261127050629_operator_collection_review_audit',
  '20261127174314_resident_capture_valuation_inputs',
  // The revaluation migration explicitly depends on pricing privacy.
  '20261127182331_private_public_buyer_intelligence',
  '20261127181026_operator_saved_asset_revaluation',
  '20261127191523_resident_acceptance_requests_and_quote_authority',
  '20261127203351_resident_secondary_review',
  '20261127204558_resident_staging_verification',
  '20261128015241_resident_secondary_review_evidence_revisions',
  '20261202032217_pilot_nonpayable_authorization',
  '20261202032352_pilot_custody_completion',
  '20261202032841_pilot_designated_driver_scope',
  '20261202034347_pilot_multi_angle_pickup',
  '20261202050833_pilot_pickup_require_authorization',
  '20261202061100_resident_asset_lifecycle',
  '20261204090000_pilot_pickup_evidence_angle_uniqueness',
  '20261211090000_driver_active_load_custody',
];

async function main() {
  const db = new PGlite();
  try {
    // Supply only platform-managed Auth and Storage objects. Watchtower's schema
    // and RPCs come from the checked-in Slice 1 bootstrap and migrations.
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create schema auth;
      create schema storage;
      create table auth.users(id uuid primary key,email text,raw_user_meta_data jsonb);
      create function auth.jwt() returns jsonb language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb,'{}'::jsonb)
      $$;
      create function auth.uid() returns uuid language sql stable as $$
        select coalesce(nullif(current_setting('request.jwt.claim.sub',true),''),auth.jwt()->>'sub')::uuid
      $$;
      create function auth.role() returns text language sql stable as $$select auth.jwt()->>'role'$$;
      grant usage on schema auth,storage to anon,authenticated,service_role;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text references storage.buckets(id),name text,primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      create function storage.foldername(text) returns text[] language sql immutable as $$
        select (string_to_array($1,'/'))[1:cardinality(string_to_array($1,'/'))-1]
      $$;
    `);
    let executing;
    const run = async (file) => {
      executing = file;
      await db.exec(readFileSync(path.join(root, file), 'utf8'));
    };
    try {
      await run('supabase/staging-bootstrap/0001_slice1_foundation.sql');
      for (const name of migrations) {
        await run(`supabase/migrations/${name}.sql`);
        if (name === '20260728110400_jobs_events_trigger_fix') {
          await run('supabase/staging-bootstrap/0006_slice1_job_grant_hardening.sql');
        }
      }
      await run('supabase/tests/resident_capture_valuation_inputs_test.sql');
      console.log('PASS: approved valuation authority');
      await run('supabase/tests/resident_staging_verification_test.sql');
      console.log('PASS: verified staging and publication guard');
      await run('supabase/tests/resident_asset_lifecycle_test.sql');
      console.log('PASS: Active Load, Intake transfer, history, access isolation and nonpayable custody');
      await run('supabase/rollbacks/20261202061100_resident_asset_lifecycle.rollback.sql');
      await run('supabase/tests/resident_asset_lifecycle_rollback_test.sql');
      console.log('PASS: actual lifecycle rollback');
      await run('supabase/rollbacks/20261204090000_pilot_pickup_evidence_angle_uniqueness.rollback.sql');
      const { rows: [pickup] } = await db.query(`select
        has_function_privilege('service_role','public.job_verify_pickup_multi(bigint,uuid,jsonb,jsonb)','execute') as multi,
        has_function_privilege('service_role','public.job_verify_pickup(uuid,bigint,uuid,text,timestamptz,numeric,numeric,numeric,jsonb)','execute') as legacy,
        to_regclass('public.job_pickup_evidence_job_type_angle_uidx') is not null as angle_guard`);
      if (pickup.multi || pickup.legacy || !pickup.angle_guard) throw new Error('Pickup rollback boundary failed.');
      console.log('PASS: pickup rollback disables verification and retains evidence schema');
    } catch (error) {
      console.error(`SQL failed in ${executing}:`, error.code, error.message, error.detail ?? '', error.where ?? '');
      process.exitCode = 1;
    }
  } finally {
    await db.close();
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });

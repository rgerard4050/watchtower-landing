import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { test } from "node:test";

const { PGlite } = await import(process.env.PGLITE_MODULE
  ? pathToFileURL(process.env.PGLITE_MODULE).href : "@electric-sql/pglite");
const root = fileURLToPath(new URL(".", import.meta.url));
const schema = readFileSync(join(root, "01-foundation.proposed.sql"), "utf8");

async function setUp(t, ids = [1]) {
  const work = mkdtempSync(join(tmpdir(), "watchtower-ingestion-"));
  const db = new PGlite();
  t.after(async () => {
    await db.close();
    rmSync(work, { recursive: true, force: true });
  });
  await db.exec("create role anon; create role authenticated; create role service_role;" +
    "create schema business_index; create table business_index.businesses(id bigint primary key);" +
    "grant usage on schema business_index to anon, authenticated, service_role;");
  for (const id of ids) await db.query("insert into business_index.businesses values ($1)", [id]);
  await db.exec(schema);
  async function scalar(sql, params) {
    const { rows } = await db.query(sql, params);
    return Object.values(rows[0])[0];
  }
  function prepare(format, file, options = [], day = "2026-01-02") {
    const path = join(work, format + ".sql");
    rmSync(path, { force: true });
    const result = JSON.parse(execFileSync("python3", ["-c", "import sys;sys.path.insert(0,sys.argv.pop(1));from ingest import foundation_test_main;foundation_test_main()", root, format, file,
      "--archive", join(work, "archive"), "--sql", path, "--url", "https://example.test/source",
      "--source-date", day, "--collected-at", "2026-01-03T12:00:00Z", ...options], { encoding: "utf8" }));
    const sql = readFileSync(path, "utf8");
    return { sql, result };
  }
  async function load(...args) {
    const prepared = prepare(...args);
    await db.exec(prepared.sql);
    return prepared;
  }
  return { db, scalar, load, prepare, work };
}
const fixture = name => join(root, "fixture-" + name);

if (process.env.WT_GEMINI_SQL && process.env.WT_GEMINI_REVIEW_SQL) {
  test("actual Gemini workbook and official reviews roll back and replay without duplicates", async t => {
    const { db, scalar } = await setUp(t);
    const intake = readFileSync(process.env.WT_GEMINI_SQL, "utf8");
    const reviews = readFileSync(process.env.WT_GEMINI_REVIEW_SQL, "utf8");
    if (process.env.WT_PRIOR_ACQUISITIONS_SQL) {
      for (const path of process.env.WT_PRIOR_ACQUISITIONS_SQL.split(";")) {
        await db.exec(readFileSync(path, "utf8"));
      }
    }
    const tables = ["ingest_providers", "ingest_acquisitions", "ingest_entities", "ingest_observations",
      "ingest_evidence", "ingest_review", "ingest_review_decisions", "ingest_profile_links", "ingest_profile_preview"];
    const snapshot = async () => {
      const counts = {};
      for (const table of tables) counts[table] = Number(await scalar(`select count(*) from business_index.${table}`));
      return counts;
    };
    const failBeforeCommit = async sql => {
      assert.match(sql, /COMMIT;\s*$/);
      await assert.rejects(db.exec(sql.replace(/COMMIT;\s*$/, "select 1/0; COMMIT;")), /division by zero/);
      await db.exec("rollback");
    };
    const baseline = await snapshot();
    await failBeforeCommit(intake);
    assert.deepEqual(await snapshot(), baseline);
    await db.exec(intake);
    const imported = await snapshot();
    for (const [table, delta] of Object.entries({ ingest_providers: 1, ingest_acquisitions: 1, ingest_entities: 100,
      ingest_observations: 150, ingest_evidence: 150, ingest_review: 150, ingest_review_decisions: 0,
      ingest_profile_links: 0, ingest_profile_preview: 0 })) {
      assert.equal(imported[table] - baseline[table], delta, table);
    }
    await failBeforeCommit(reviews);
    assert.deepEqual(await snapshot(), imported);
    await db.exec(reviews);
    const reviewed = await snapshot();
    assert.deepEqual(reviewed, { ...imported, ingest_review_decisions: imported.ingest_review_decisions + 28 });
    await db.exec(intake);
    await db.exec(reviews);
    assert.deepEqual(await snapshot(), reviewed);
    const batch = await db.query("select acquisition_id, source_url, content_sha256, byte_count, rights_at_collection " +
      "from business_index.ingest_acquisitions where provider_key='gemini-intelligence-workbook'");
    assert.equal(batch.rows.length, 1);
    const [{ acquisition_id, source_url, content_sha256, byte_count, rights_at_collection }] = batch.rows;
    assert.equal(acquisition_id, "a040fc3f35233992a8a3cae78c8a6e03cc062fe0bb8f661922e2a557fcf661e0");
    assert.equal(source_url, `urn:sha256:${content_sha256}`);
    assert.equal(Number(byte_count), 55049);
    assert.equal(rights_at_collection, "review_required");
    const scope = " from business_index.ingest_observations where provider_key='gemini-intelligence-workbook'";
    assert.equal(await scalar("select count(*)::int" + scope + " and fact->>'registration_id'='UNKNOWN'"), 13);
    assert.equal(await scalar("select count(*)::int" + scope + " and fact->>'formation_date'='UNKNOWN'"), 36);
    assert.equal(await scalar("select count(*)::int" + scope + " and fact_kind='commercial_opportunity'"), 50);
    assert.equal(await scalar("select count(*)::int" + scope + " and verification <> 'reported'"), 0);
    assert.equal(await scalar("select effective_on::text" + scope + " and fact->>'source_id'='SIG-023'"), "2025-09-12");
    assert.equal(await scalar("select (rationale::jsonb)->>'corrected_event_date' " +
      "from business_index.ingest_review_decisions where rationale like '%SIG-023%'"), "2025-10-07");
    await assert.rejects(db.exec("update business_index.ingest_review_decisions set rationale='rewritten' " +
      "where reviewer='independent-source-review:2026-12-11'"), /append-only/);
    console.log(JSON.stringify({ baseline, imported, reviewed, acquisition_id }));
  });
}

if (process.env.WT_OVERTURE_SQL && process.env.WT_DBPR_SQL) {
  test("replays acquired Places and DBPR evidence without joining their identities", async t => {
    const { db, scalar } = await setUp(t);
    const sql = [process.env.WT_OVERTURE_SQL, process.env.WT_DBPR_SQL].map(path => readFileSync(path, "utf8"));
    for (const statement of sql) await db.exec(statement);
    const count = async table => Number(await scalar(`select count(*) from business_index.${table}`));
    const tables = ["ingest_acquisitions", "ingest_entities", "ingest_observations", "ingest_evidence",
      "ingest_quarantine", "ingest_review", "ingest_profile_links", "ingest_profile_preview"];
    const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async name => [name, await count(name)])));
    const before = await snapshot();
    assert.equal(before.ingest_acquisitions, 2);
    assert.equal(before.ingest_profile_links, 0);
    assert.equal(before.ingest_profile_preview, 0);
    assert.ok(before.ingest_quarantine > 0);
    const distribution = (await db.query(
      "select entity_kind, count(*)::int n from business_index.ingest_entities group by entity_kind order by entity_kind"
    )).rows;
    assert.deepEqual(distribution.map(row => row.entity_kind), ["establishment", "license"]);
    assert.ok(distribution.every(row => row.n > 1000));
    for (const statement of sql) await db.exec(statement);
    assert.deepEqual(await snapshot(), before);
    console.log(JSON.stringify({ acquired: before, entities: distribution }));
  });
}

test("Batch 02 needs an admitted, direct Sunbiz record to reuse a Batch 01 candidate", async t => {
  const { db, load, work } = await setUp(t);
  const name = id => `Fixture Contractor ${id}`;
  const registration = id => `L26000000${String(id).padStart(3, "0")}`;
  const sunbiz = id => "https://search.sunbiz.org/Inquiry/CorporationSearch/SearchResultDetail?" +
    `aggregateId=flal-${registration(id).toLowerCase()}-00000000-0000-4000-8000-000000000000`;
  const original = {
    metadata: { batch: "Gemini Batch 01" },
    businesses: Array.from({ length: 140 }, (_, index) => ({
      business_id: `B01-${String(index + 1).padStart(3, "0")}`, legal_name: name(index + 1),
      registration_number: registration(index + 1), source_type: "official_sunbiz",
      source_url: sunbiz(index + 1), state: "FL",
    })),
  };
  const fields = ["original_business_id", "legal_business_name", "trading_name", "field_being_verified",
    "previous_observed_value", "newly_observed_value", "original_evidence_url", "observation_date",
    "verification_status", "remaining_uncertainty", "commercial_opportunity", "business_contact_channel",
    "source_restrictions"];
  const claim = (id, field, previous, evidence, observed = "2026-01-02") => [
    `WT-${String(id).padStart(3, "0")}`, name(id), "", field, previous, "reported", evidence, observed,
    "REPORTED", "", "", "", "",
  ].join(",");
  const payload = {
    metadata: { batch: "WATCHTOWER_BATCH_02", observed_at: "2026-01-02" },
    sunbiz_corporate_records: [1, 2].map(id => ({
      original_business_id: `WT-00${id}`, legal_name: name(id), sunbiz_doc_id: registration(id), status: "ACTIVE",
    })),
    dbpr_professional_licenses: [], expanded_track_signals: [],
  };
  const baseline = join(work, "batch01-review-fixture.json");
  const source = join(work, "batch02-review-fixture.txt");
  writeFileSync(baseline, JSON.stringify(original));
  writeFileSync(source, [fields.join(","),
    claim(1, "corp_registration_match", "", sunbiz(1), "2026-01-01"),
    claim(1, "prof_license_match", `Not ${registration(1)}`, "https://example.test/unverified"),
    claim(2, "corp_registration_match", "", sunbiz(2)),
    claim(3, "prof_license_match", `Sunbiz ${registration(3)} ACTIVE`, "https://www.myfloridalicense.com/"),
    "Package B", "JSON", JSON.stringify(payload), "5. Top", "",
  ].join("\n"));
  await load("batch02", source, ["--batch01-json", baseline, "--inventory", fixture("inventory.json")]);
  const { rows } = await db.query("select fact->>'watchtower_id' as wt, entity_key from business_index.ingest_observations " +
    "where fact_kind='reported_verification_delta' order by wt");
  assert.deepEqual(rows, [
    { wt: "WT-001", entity_key: "gemini:batch02:WT-001" },
    { wt: "WT-002", entity_key: "gemini:batch01:B01-002" },
    { wt: "WT-003", entity_key: "gemini:batch02:WT-003" },
  ]);
});

test("replays Batch 01, keeps a restricted license separate and sends weak matches to review", async t => {
  const { db, scalar, load, work } = await setUp(t);
  const { sql } = await load("batch01", fixture("batch.json"), ["--inventory", fixture("inventory.json")]);
  const tables = ["ingest_acquisitions","ingest_entities","ingest_profile_links",
    "ingest_observations","ingest_evidence","ingest_quarantine","ingest_review"];
  const snapshot = () => Promise.all(tables.map(table => scalar("select count(*) from business_index." + table)));
  const before = await snapshot();
  await db.exec(sql);
  assert.deepEqual(await snapshot(), before);
  assert.equal(readdirSync(join(work, "archive")).length, 1);
  assert.equal(await scalar("select count(*) from business_index.ingest_entities where entity_kind='registration'"), 2);
  assert.equal(await scalar("select count(*) from business_index.ingest_entities where entity_kind='license'"), 1);
  assert.equal(await scalar("select count(*) from business_index.ingest_observations where fact_kind='restricted_license_candidate'"), 1);
  assert.equal(await scalar("select count(*) from business_index.ingest_quarantine"), 1);
  assert.equal(await scalar("select count(*) from business_index.ingest_profile_links"), 1);
  assert.equal(await scalar("select count(*) from business_index.ingest_pending_reviews where reason='reconcile_staging_candidates'"), 1);
  assert.equal(await scalar("select effective_on::text from business_index.ingest_observations where fact_kind='reported_history'"), "2026-01-01");
  assert.equal(await scalar("select count(*) from business_index.ingest_observations where verification <> 'reported'"), 0);
  assert.equal(await scalar("select count(*) from business_index.ingest_profile_preview"), 0);
  const time = await scalar("select count(*) from business_index.ingest_observations");
  await assert.rejects(db.exec("update business_index.ingest_observations set fact='{}'"), /append-only/);
  assert.equal(await scalar("select count(*) from business_index.ingest_observations"), time);
});

test("DBPR replay, duplicate evidence and status conflict retain distinct dates", async t => {
  const { db, scalar, load } = await setUp(t);
  const { sql } = await load("dbpr-construction", fixture("dbpr.csv"));
  const pending = await scalar("select count(*) from business_index.ingest_pending_reviews");
  await db.exec(sql);
  assert.equal(await scalar("select count(*) from business_index.ingest_pending_reviews"), pending);
  assert.equal(await scalar("select count(*) from business_index.ingest_observations"), 3);
  assert.equal(await scalar("select count(*) from business_index.ingest_evidence"), 6);
  assert.equal(await scalar("select count(*) from business_index.ingest_quarantine"), 1);
  assert.equal(await scalar("select count(*) from business_index.ingest_pending_reviews where reason='conflicting_status_same_date'"), 2);
  await load("dbpr-electrical", fixture("dbpr.csv"), [], "2026-01-03");
  assert.equal(await scalar("select count(*) from business_index.ingest_entities"), 1);
  assert.equal(await scalar("select count(distinct observed_on) from business_index.ingest_observations"), 2);
  assert.equal(await scalar("select count(*) from business_index.ingest_profile_links"), 0);
});

test("accepts the live construction layout and quarantines uncorroborated identifiers", async t => {
  const { scalar, load, work } = await setUp(t);
  const file = join(work, "construction-live-layout.csv");
  const row = ["06", "CBC", "Fixture Licensee", "Fixture Company", "", "", "", "", "OCALA", "FL",
    "34471", "52", "0001234", "C", "A", "", "09/16/2024", "08/31/2028", "", "", "CBC001234", ""];
  const conflicting = [...row];
  conflicting[20] = "CBC001235";
  const unexpectedTail = [...row];
  unexpectedTail[21] = "unexpected";
  writeFileSync(file, [row, conflicting, unexpectedTail].map(fields => fields.join(",")).join("\r\n") + "\r\n");
  const { result } = await load("dbpr-construction", file);
  assert.deepEqual(result.prepared, { license_record: 1, license_status: 1, quarantine: 2 });
  assert.equal(await scalar("select entity_key from business_index.ingest_entities"), "us-fl:dbpr:CBC001234");
});

test("Sunbiz validates byte offsets and a missing row produces no entity change", async t => {
  const { db, scalar, load, work } = await setUp(t);
  const layout = ["--layout", fixture("sunbiz-layout.json")];
  const { sql } = await load("sunbiz-quarterly", fixture("sunbiz.txt"), layout);
  await db.exec(sql);
  await load("sunbiz-daily", fixture("sunbiz.txt"), layout, "2026-01-03");
  assert.equal(await scalar("select count(*) from business_index.ingest_quarantine"), 2);
  assert.equal(await scalar("select count(*) from business_index.ingest_observations"), 4);
  assert.equal(await scalar("select count(*) from business_index.ingest_entities"), 1);
  const empty = join(work, "empty.txt");
  writeFileSync(empty, "");
  await load("sunbiz-quarterly", empty, layout, "2026-04-01");
  assert.equal(await scalar("select count(*) from business_index.ingest_observations"), 4);
  assert.equal(await scalar("select count(*) from business_index.ingest_entities"), 1);
});

test("property and procurement JSONL have independent namespaces and quarantine unexpected fields", async t => {
  const { scalar, load } = await setUp(t);
  await load("normalized", fixture("normalized.jsonl"),
    ["--provider","fixture-county","--jurisdiction","US-FL","--authority","Fixture County"]);
  assert.equal(await scalar("select count(*) from business_index.ingest_entities"), 4);
  assert.equal(await scalar("select count(*) from business_index.ingest_quarantine"), 1);
});

test("approved preview requires a confirmed decision and a linked, reusable acquisition", async t => {
  const { db, scalar, load } = await setUp(t);
  await db.exec("insert into business_index.ingest_providers values " +
    "('gemini-batch-01','US-FL','Fixture authority','test-terms','approved',null)");
  await load("batch01", fixture("batch.json"), ["--inventory", fixture("inventory.json")]);
  await db.exec("insert into business_index.ingest_profile_copy " +
    "select 1,review_id,'Fixture Roofing','fixture-roofing','Roofing','Example','FL' " +
    "from business_index.ingest_pending_reviews where entity_key='us-fl:sunbiz:L26000000001' " +
    "and reason='verify_reported_registration'");
  assert.equal(await scalar("select count(*) from business_index.ingest_profile_preview"), 0);
  await db.exec("insert into business_index.ingest_review_decisions(review_id,reviewer,decision,rationale) " +
    "select review_id,'fixture reviewer','confirmed','fixture approval' from business_index.ingest_profile_copy");
  const { rows } = await db.query("select * from business_index.ingest_profile_preview");
  assert.deepEqual(rows, [{ public_slug: "fixture-roofing", public_name: "Fixture Roofing",
    industry: "Roofing", city: "Example", region: "FL", robots: "noindex,nofollow" }]);
  await db.exec("update business_index.ingest_providers set policy_version='fixture-revised-terms'");
  assert.equal(await scalar("select count(*) from business_index.ingest_profile_preview"), 0);
});

test("anonymous and authenticated roles cannot read claims or use the ingestion function", async t => {
  const { scalar } = await setUp(t);
  for (const role of ["anon", "authenticated", "service_role"]) {
    assert.equal(await scalar("select has_function_privilege($1,'business_index.ingest_append(text,jsonb)','execute')", [role]), false);
  }
  for (const role of ["anon", "authenticated"]) {
    assert.equal(await scalar("select has_table_privilege($1,'business_index.ingest_profile_preview','select')", [role]), false);
    assert.equal(await scalar("select has_table_privilege($1,'business_index.ingest_observations','select')", [role]), false);
  }
});

if (process.env.BATCH01_JSON && process.env.STAGING_INVENTORY_JSON) {
  test("real Drive Batch 01 reconciles 140 candidates locally and replays without duplicates", async t => {
    const inventory = JSON.parse(readFileSync(process.env.STAGING_INVENTORY_JSON, "utf8"));
    const { db, scalar, load, work } = await setUp(t, inventory.map(row => row.id));
    const report = join(work, "reconciliation.json");
    const { sql, result } = await load("batch01", process.env.BATCH01_JSON,
      ["--inventory", process.env.STAGING_INVENTORY_JSON, "--reconciliation", report], "2026-12-03");
    const matches = Object.values(JSON.parse(readFileSync(report, "utf8")));
    assert.equal(matches.length, 140);
    assert.equal(await scalar("select count(*) from business_index.ingest_observations where fact_kind='business_candidate'"), 139);
    assert.equal(await scalar("select count(*) from business_index.ingest_observations where fact_kind='restricted_license_candidate'"), 1);
    assert.equal(await scalar("select count(*) from business_index.ingest_entities where entity_kind='license'"), 9);
    assert.equal(await scalar("select count(*) from business_index.ingest_quarantine"), 0);
    assert.equal(await scalar("select count(*) from business_index.ingest_profile_preview"), 0);
    const relevant = ["ingest_acquisitions","ingest_entities","ingest_profile_links",
      "ingest_observations","ingest_evidence","ingest_quarantine","ingest_review"];
    const snapshot = async () => Object.fromEntries(await Promise.all(relevant.map(async table => [
      table, await scalar("select count(*)::int from business_index." + table),
    ])));
    const before = await snapshot();
    await db.exec(sql);
    assert.deepEqual(await snapshot(), before);
    console.log(JSON.stringify({ checksum: result.sha256, staging: inventory.length,
      reconciliation: Object.fromEntries(Object.entries(Object.groupBy(matches, row => row.match)).map(([status, rows]) => [status, rows.length])),
      inserted: before }));
  });
}

if (process.env.BATCH01_JSON && process.env.STAGING_INVENTORY_JSON && process.env.BATCH02_TEXT) {
  test("real Batch 02 rolls back on failure, preserves Batch 01 and replays without duplicates", async t => {
    const inventory = JSON.parse(readFileSync(process.env.STAGING_INVENTORY_JSON, "utf8"));
    const { db, scalar, load, prepare, work } = await setUp(t, inventory.map(row => row.id));
    await load("batch01", process.env.BATCH01_JSON, ["--inventory", process.env.STAGING_INVENTORY_JSON], "2026-12-03");
    const report = join(work, "batch02-reconciliation.json");
    const { sql } = prepare("batch02", process.env.BATCH02_TEXT, [
      "--inventory", process.env.STAGING_INVENTORY_JSON, "--batch01-json", process.env.BATCH01_JSON,
      "--reconciliation", report,
    ], "2026-12-04");
    const matches = Object.groupBy(Object.values(JSON.parse(readFileSync(report, "utf8"))), row => row.status);
    assert.equal(matches.review_ordinal_candidate.length, 30);
    assert.equal(matches.no_structured_delta.length, 110);
    assert.equal(matches.exact_registration_anchor, undefined);
    assert.match(sql, /^BEGIN;[\s\S]*\bCOMMIT;\s*$/);
    const tables = ["businesses", "ingest_acquisitions", "ingest_entities", "ingest_profile_links",
      "ingest_observations", "ingest_evidence", "ingest_quarantine", "ingest_review"];
    const counts = async () => Object.fromEntries(await Promise.all(tables.map(async name => [
      name, await scalar(`select count(*)::int from business_index.${name}`),
    ])));
    const before = await counts();
    const baselineFingerprints = () => db.query("select encode(fingerprint,'hex') as hash " +
      "from business_index.ingest_observations where provider_key='gemini-batch-01' order by fingerprint");
    const originalBatch01 = await baselineFingerprints();
    await assert.rejects(db.exec(sql.replace(/COMMIT;\s*$/, "SELECT 1/0; COMMIT;")), /division by zero/);
    await db.exec("ROLLBACK;");
    assert.deepEqual(await counts(), before);
    await db.exec(sql);
    const imported = await counts();
    assert.equal(imported.ingest_observations - before.ingest_observations, 83);
    assert.equal(imported.ingest_evidence - before.ingest_evidence, 83);
    assert.equal(imported.ingest_quarantine - before.ingest_quarantine, 0);
    assert.equal(imported.ingest_profile_links - before.ingest_profile_links, 0);
    assert.equal(imported.businesses, before.businesses);
    assert.deepEqual(await baselineFingerprints(), originalBatch01);
    assert.equal(await scalar("select count(*) from business_index.ingest_observations " +
      "where provider_key='gemini-batch-02' and verification<>'reported'"), 0);
    assert.equal(await scalar("select count(*) from business_index.ingest_profile_preview"), 0);
    assert.equal(await scalar("select entity_key from business_index.ingest_observations " +
      "where provider_key='gemini-batch-02' and fact_kind='reported_verification_delta' " +
      "and fact->>'watchtower_id'='WT-046'"), "gemini:batch02:WT-046");
    await db.exec(sql);
    assert.deepEqual(await counts(), imported);
    console.log(JSON.stringify({ rollback: "passed", batch01_preserved: true,
      batch02_observations: 83, batch02_evidence: 83, replay_rows: 0,
      review_ordinal_candidates: 30, no_structured_delta: 110 }));
  });
}

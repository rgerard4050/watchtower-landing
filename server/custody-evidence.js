'use strict';

const { evidenceBytes, evidenceHash, readStoredPhoto, signedPreview } = require('./resident');
const { compareEvidencePhotos } = require('./evidence-comparison');
const { residentLabel } = require('./resident-presentation');

const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SHA256 = /^[a-f0-9]{64}$/;

function evidencePath(path, prefix) {
  return typeof path === 'string' && typeof prefix === 'string' && path.startsWith(prefix)
    && /^[a-z0-9/._-]+$/i.test(path) && !path.includes('..');
}

async function collectionForScan(readRows, scanId) {
  if (!UUID.test(scanId ?? '')) return null;
  const [collection] = await readRows(`scan_collections?staged_scan_id=eq.${scanId}&status=eq.STAGED_LOCKED`
    + '&select=id,resident_user_id,item_count,final_staging_photo_path&limit=1');
  if (!UUID.test(collection?.id ?? '') || !UUID.test(collection?.resident_user_id ?? '')) return null;
  return collection;
}

async function loadCollectionEvidence(readRows, collection) {
  const prefix = `${collection.resident_user_id}/${collection.id}/`;
  const inventory = await readRows(`scan_collection_items?collection_id=eq.${collection.id}&status=eq.accepted`
    + '&select=id,summary,client_item_id,analysis_id,evidence_object_path,evidence_status&order=id&limit=21');
  const captures = inventory.map(({ client_item_id }) => client_item_id).filter((id) => UUID.test(id));
  const records = captures.length ? await readRows(
    `scan_capture_analyses?resident_user_id=eq.${collection.resident_user_id}&status=eq.ANALYZED`
    + `&capture_id=in.(${captures.join(',')})&select=capture_id,analysis`,
  ) : [];
  const provenance = new Map(records.map(({ capture_id, analysis }) => [capture_id, analysis]));
  const items = inventory.map((item) => {
    const analysis = provenance.get(item.client_item_id);
    const scoped = UUID.test(item.id) && item.evidence_status === 'attached'
      && UUID.test(item.analysis_id) && analysis?.analysisId === item.analysis_id
      && analysis.captureId === item.client_item_id && analysis.collectionId === collection.id
      && analysis.residentUserId === collection.resident_user_id;
    const evidence = scoped ? [
      [item.evidence_object_path, analysis.imageSha256],
      [analysis.additionalEvidenceObjectPath, analysis.additionalImageSha256],
    ] : [];
    const photos = evidence.flatMap(([path, hash], index) => evidencePath(path, prefix) && SHA256.test(hash)
      ? [{ id: `${item.id}-${index + 1}`, path, hash }] : []);
    const hasRequiredViews = photos[0]?.id === `${item.id}-1` && (!analysis?.additionalImageSha256 || photos.length === 2);
    return { assetId: item.id, summary: residentLabel(item.summary, 'Recorded material'), photos, hasRequiredViews };
  });
  const stagingPath = evidencePath(collection.final_staging_photo_path, `${prefix}staging/`)
    ? collection.final_staging_photo_path : null;
  return {
    collectionId: collection.id, itemCount: collection.item_count, items, stagingPath,
    ready: Boolean(stagingPath) && items.length > 0 && items.length <= 20 && items.length === collection.item_count
      && items.every(({ hasRequiredViews }) => hasRequiredViews),
  };
}

async function presentCollectionEvidence(context) {
  const [stagingPhoto, items] = await Promise.all([
    signedPreview(context.stagingPath),
    Promise.all(context.items.map(async ({ assetId, summary, photos }) => ({
      assetId, summary, photos: (await Promise.all(photos.map(({ path }) => signedPreview(path)))).filter(Boolean),
    }))),
  ]);
  return {
    collectionId: context.collectionId,
    itemCount: context.itemCount,
    ready: context.ready && Boolean(stagingPhoto) && items.every((item, index) => item.photos.length === context.items[index].photos.length),
    stagingPhoto,
    items,
  };
}

function pickupPhoto(imageBase64) {
  const bytes = evidenceBytes(imageBase64);
  if (bytes.length < 32 || !bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
    || !bytes.subarray(-2).equals(Buffer.from([255, 217]))) {
    throw Object.assign(new Error('Capture a fresh JPEG pickup photo.'), { status: 422 });
  }
  return { bytes, hash: evidenceHash(bytes), imageBase64 };
}

async function comparePickup(context, pickup, captureId) {
  return comparePickupBatch(context, [{ ...pickup, captureId }]);
}

async function comparePickupBatch(context, pickups) {
  const unavailable = (message) => Object.assign(new Error(message), { status: 409 });
  if (!context.ready) throw unavailable('The staged collection evidence is incomplete. Ask Watchtower to review this job.');
  const originals = context.items.flatMap(({ photos }) => photos);
  if (originals.length > 28) throw unavailable('This collection requires an Operator evidence review.');
  let sources;
  try {
    sources = await Promise.all([
      readStoredPhoto(context.stagingPath),
      ...originals.map(({ path, hash }) => readStoredPhoto(path, hash)),
    ]);
  } catch {
    throw unavailable('The staged evidence could not be verified. Ask Watchtower to review this job.');
  }
  if (sources.some(({ hash }) => pickups.some(pickup => hash === pickup.hash))) {
    throw Object.assign(new Error('Take a new pickup photo. Resident evidence cannot be reused.'), { status: 422 });
  }
  const evidence = [
    { id: 'final-staging', phase: 'staging', imageBase64: sources[0].imageBase64 },
    ...originals.map(({ id }, index) => ({ id, phase: 'original', imageBase64: sources[index + 1].imageBase64 })),
    ...pickups.map(pickup => ({ id: pickup.captureId, phase: 'pickup', imageBase64: pickup.imageBase64 })),
  ];
  if (evidence.reduce((size, { imageBase64 }) => size + imageBase64.length, 0) > 15 * 1024 * 1024) {
    throw unavailable('This collection requires an Operator evidence review.');
  }
  const manifest = context.items.map(({ assetId, photos }) => ({
    assetId, expectedQuantity: 1, originalPhotoIds: photos.map(({ id }) => id), stagingPhotoIds: ['final-staging'],
  }));
  const report = await compareEvidencePhotos(manifest, evidence, 'pickup');
  return { report, stagingHash: sources[0].hash, referenceBytes: sources.map(source => Buffer.from(source.imageBase64, 'base64')) };
}

module.exports = { evidencePath, collectionForScan, loadCollectionEvidence, presentCollectionEvidence, pickupPhoto, comparePickup, comparePickupBatch };

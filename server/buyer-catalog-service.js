'use strict';

const { createHash } = require('node:crypto');
const { catalogFresh, observeCatalog, sourceApproval, sources } = require('./buyer-public-catalog');
const { getMaterial } = require('./material-catalog');
const { serviceRpc } = require('./resident');

function referenceRates(snapshots, now = Date.now(), permission = sourceApproval) {
  return snapshots.flatMap((snapshot) => {
    if (!Object.hasOwn(sources, snapshot.sourceId) || !permission(snapshot.sourceId)
      || snapshot.approval !== permission(snapshot.sourceId) || !catalogFresh(snapshot.effectiveOn, snapshot.observedAt, now)) return [];
    const expiresAt = new Date(Math.min(Date.parse(snapshot.observedAt) + 36 * 60 * 60 * 1000,
      Date.parse(`${snapshot.effectiveOn}T00:00:00Z`) + 7 * 24 * 60 * 60 * 1000)).toISOString();
    return snapshot.rows.filter((row) => {
      const material = getMaterial(row.materialId);
      return material && material.safety !== 'restricted' && row.availability === 'published'
        && Number.isFinite(row.lowPerLb) && row.lowPerLb > 0 && row.lowPerLb === row.highPerLb;
    }).map((row) => ({
      id: createHash('sha256').update(`${snapshot.sourceId}:${row.key}:${snapshot.effectiveOn}:${row.lowPerLb}`).digest('hex'),
      sourceType: 'published_reference', currency: 'USD', unit: 'lb',
      grade: row.grade, materialId: row.materialId, pricePerLb: row.lowPerLb,
      publishedOn: snapshot.effectiveOn, expiresAt, sourceId: snapshot.sourceId, observedAt: snapshot.observedAt,
    }));
  });
}

async function lookupReferenceRates() {
  if (!Object.keys(sources).some(sourceApproval)) return [];
  try {
    const snapshots = await serviceRpc('current_buyer_public_catalog');
    return Array.isArray(snapshots) ? referenceRates(snapshots) : [];
  } catch (error) {
    console.warn('Buyer reference lookup unavailable.', error.databaseCode || error.name);
    return [];
  }
}

async function refreshSource(sourceId, record = serviceRpc) {
  const report = await observeCatalog(sourceId, sourceApproval(sourceId));
  if (report.status === 'permission_pending') return { sourceId, status: report.status };
  return { sourceId, ...await record('record_buyer_public_catalog', { p_report: report }) };
}

module.exports = { lookupReferenceRates, referenceRates, refreshSource };

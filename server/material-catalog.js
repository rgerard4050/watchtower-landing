'use strict';

const CATALOG_VERSION = '1.0.0';

const MATERIALS = Object.freeze([
  { id: 'aluminum_ubc', family: 'metal', name: 'Aluminum beverage cans', aliases: ['aluminum cans', 'soda cans', 'ubc'], safety: 'standard' },
  { id: 'aluminum_scrap', family: 'metal', name: 'Aluminum scrap', aliases: ['clean aluminum', 'aluminum scrap'], safety: 'standard' },
  { id: 'copper_wire', family: 'metal', name: 'Copper wire', aliases: ['copper wire', 'insulated copper wire'], safety: 'conditional' },
  { id: 'copper_scrap', family: 'metal', name: 'Copper scrap', aliases: ['copper pipe', 'copper scrap'], safety: 'standard' },
  { id: 'brass', family: 'metal', name: 'Brass', aliases: ['brass', 'brass fittings'], safety: 'standard' },
  { id: 'ferrous_steel', family: 'metal', name: 'Steel scrap', aliases: ['steel', 'scrap steel', 'iron'], safety: 'standard' },
  { id: 'hdpe', family: 'plastic', name: 'HDPE plastic', aliases: ['hdpe', 'number 2 plastic'], safety: 'standard' },
  { id: 'pet', family: 'plastic', name: 'PET plastic', aliases: ['pet', 'number 1 plastic'], safety: 'standard' },
  { id: 'cardboard', family: 'fiber', name: 'Cardboard', aliases: ['cardboard', 'corrugated cardboard', 'occ'], safety: 'standard' },
  { id: 'circuit_board', family: 'electronics', name: 'Circuit boards', aliases: ['circuit board', 'circuit boards', 'pcb'], safety: 'specialist' },
  { id: 'battery', family: 'electronics', name: 'Batteries', aliases: ['battery', 'batteries', 'lithium battery', 'lead acid battery'], safety: 'restricted' },
  { id: 'pressurized_container', family: 'container', name: 'Pressurized containers', aliases: ['aerosol can', 'propane tank', 'pressurized container'], safety: 'restricted' },
  { id: 'chemical_container', family: 'container', name: 'Chemical containers', aliases: ['fuel container', 'chemical container', 'solvent container'], safety: 'restricted' },
  { id: 'broken_glass', family: 'glass', name: 'Broken glass', aliases: ['broken glass', 'glass shards'], safety: 'restricted' },
  { id: 'medical_sharps', family: 'medical', name: 'Medical sharps', aliases: ['medical sharps', 'used needle', 'syringe'], safety: 'restricted' }
].map(material => Object.freeze({
  ...material,
  aliases: Object.freeze(material.aliases)
})));

function normalize(value) {
  return typeof value === 'string'
    ? value.toLowerCase().trim().replace(/\s+/g, ' ')
    : '';
}

function getMaterial(id) {
  return MATERIALS.find(material => material.id === id) || null;
}

function classifyMaterial(value) {
  const normalized = normalize(value);
  if (!normalized) return null;

  return MATERIALS.find(material =>
    material.id === normalized ||
    normalize(material.name) === normalized ||
    material.aliases.includes(normalized)
  ) || null;
}

module.exports = {
  CATALOG_VERSION,
  MATERIALS,
  getMaterial,
  classifyMaterial
};

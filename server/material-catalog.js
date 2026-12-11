'use strict';

const CATALOG_VERSION = '1.1.0';

const MATERIALS = Object.freeze([
  { id: 'aluminum_ubc', family: 'metal', name: 'Aluminum beverage cans', aliases: ['aluminum cans', 'soda cans', 'ubc'], safety: 'standard' },
  { id: 'aluminum_scrap', family: 'metal', name: 'Aluminum scrap', aliases: ['aluminum', 'aluminium', 'clean aluminum', 'sheet aluminum', 'cast aluminum', 'extruded aluminum'], safety: 'standard' },
  { id: 'copper_wire', family: 'metal', name: 'Copper wire', aliases: ['copper wire', 'insulated copper wire', 'insulated wire', 'power supply cable', 'tv cable', 'christmas lights', 'ribbon cable'], safety: 'conditional' },
  { id: 'bare_copper_wire', family: 'metal', name: 'Bare copper wire', aliases: ['bare bright copper', 'bare bright wire', 'bare bright copper wire', 'uninsulated copper wire'], safety: 'standard' },
  { id: 'copper_scrap', family: 'metal', name: 'Copper scrap', aliases: ['copper', 'copper pipe', 'copper tubing', 'copper yoke'], safety: 'standard' },
  { id: 'brass', family: 'metal', name: 'Brass', aliases: ['brass', 'brass fittings', 'yellow brass', 'red brass'], safety: 'standard' },
  { id: 'ferrous_steel', family: 'metal', name: 'Steel scrap', aliases: ['steel', 'scrap steel', 'iron'], safety: 'standard' },
  { id: 'stainless_steel', family: 'metal', name: 'Stainless steel', aliases: ['304 stainless steel', '316 stainless steel'], safety: 'standard' },
  { id: 'zinc', family: 'metal', name: 'Zinc', aliases: ['zinc scrap'], safety: 'standard' },
  { id: 'electric_motor', family: 'metal', name: 'Electric motor', aliases: ['electric motors', 'small electric motor', 'electric motor assembly'], safety: 'conditional' },
  { id: 'radiator', family: 'metal', name: 'Radiator scrap', aliases: ['radiator', 'radiators', 'brass radiator', 'aluminum copper radiator', 'ac radiator'], safety: 'conditional' },
  { id: 'hdpe', family: 'plastic', name: 'HDPE plastic', aliases: ['hdpe', 'number 2 plastic'], safety: 'standard' },
  { id: 'pet', family: 'plastic', name: 'PET plastic', aliases: ['pet', 'number 1 plastic'], safety: 'standard' },
  { id: 'cardboard', family: 'fiber', name: 'Cardboard', aliases: ['cardboard', 'corrugated cardboard', 'occ'], safety: 'standard' },
  { id: 'circuit_board', family: 'electronics', name: 'Circuit boards', aliases: ['circuit board', 'pcb', 'printed circuit board', 'motherboard', 'computer motherboard', 'laptop motherboard', 'pc motherboard', 'cell phone board', 'daughterboard'], safety: 'specialist' },
  { id: 'processor', family: 'electronics', name: 'Computer processors', aliases: ['cpu', 'cpu chip', 'processor', 'computer processor', 'computer cpu'], safety: 'specialist' },
  { id: 'computer_memory', family: 'electronics', name: 'Computer memory', aliases: ['ram', 'ram module', 'memory module', 'memory card', 'desktop ram', 'laptop ram'], safety: 'specialist' },
  { id: 'connector_scrap', family: 'electronics', name: 'Connector ends', aliases: ['connector end', 'gold connector ends', 'gold plated connector', 'gold finger scrap', 'clean gold fingers'], safety: 'specialist' },
  { id: 'electronics_device', family: 'electronics', name: 'Whole electronic devices', aliases: ['laptop', 'desktop pc', 'pc tower', 'cellphone', 'cell phone', 'smartphone', 'network router', 'router', 'modem', 'networking equipment'], safety: 'conditional' },
  { id: 'hard_drive', family: 'electronics', name: 'Hard drives', aliases: ['hard drive', 'hard disk drive', 'hard drive with board'], safety: 'conditional' },
  { id: 'electronics_parts', family: 'electronics', name: 'Other electronic parts', aliases: ['power supply', 'dvd drive', 'cd drive', 'dvd/cd drive'], safety: 'conditional' },
  { id: 'battery', family: 'electronics', name: 'Batteries', aliases: ['battery', 'batteries', 'lithium battery', 'lead acid battery', 'laptop battery', 'car battery'], safety: 'restricted' },
  { id: 'lead', family: 'metal', name: 'Lead sources', aliases: ['lead', 'lead scrap', 'lead wheel weights'], safety: 'restricted' },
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

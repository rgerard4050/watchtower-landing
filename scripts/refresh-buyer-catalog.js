'use strict';

const { getSupabaseConfig } = require('../server/supabase-config');
const { serviceRpc } = require('../server/resident');
const { refreshSource } = require('../server/buyer-catalog-service');
const { sources } = require('../server/buyer-public-catalog');

async function main() {
  const { SUPABASE_URL } = getSupabaseConfig();
  if (SUPABASE_URL !== 'https://mxfpeayghriqoctjzqlz.supabase.co') throw new Error('Staging project is required.');
  await serviceRpc('current_buyer_public_catalog');
  for (const sourceId of Object.keys(sources)) {
    const result = await refreshSource(sourceId);
    console.log(JSON.stringify(result));
    if (['unavailable', 'layout_changed'].includes(result.status)) process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error('Staging catalog refresh failed.', error.databaseCode || error.name);
  process.exitCode = 1;
});

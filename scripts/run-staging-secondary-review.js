'use strict';

const { getSupabaseConfig } = require('../server/supabase-config');
const { runOneReview } = require('../server/secondary-review');

async function main() {
  const { SUPABASE_URL } = getSupabaseConfig();
  if (SUPABASE_URL !== 'https://mxfpeayghriqoctjzqlz.supabase.co') throw new Error('Worker requires the Watchtower staging project.');
  let processed = 0;
  while (processed < 8 && await runOneReview()) processed += 1;
  console.log(`Processed ${processed} secondary review jobs.`);
}

main().catch(() => {
  console.error('Secondary review did not finish. Expired leases are recoverable.');
  process.exitCode = 1;
});

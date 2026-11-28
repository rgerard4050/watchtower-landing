'use strict';

const { getSupabaseConfig } = require('../server/supabase-config');
const { runOneReview } = require('../server/secondary-review');
const { ReviewFailure } = require('../server/secondary-review-diagnostics');

function report(result) {
  console.log(JSON.stringify(result ?? { claimed: false }));
  if (!result?.applied || result.failure) process.exitCode = 1;
}

async function main() {
  const { SUPABASE_URL } = getSupabaseConfig();
  if (SUPABASE_URL !== 'https://mxfpeayghriqoctjzqlz.supabase.co') throw new ReviewFailure('worker_configuration', 'configuration');
  const args = process.argv.slice(2);
  if (args.length) {
    if (args[0] !== '--once' || ![1, 3].includes(args.length) || (args.length === 3 && args[1] !== '--capture-id')) {
      throw new ReviewFailure('worker_configuration', 'configuration');
    }
    report(await runOneReview({ captureId: args[2] }));
    return;
  }
  let processed = 0;
  while (processed < 8) {
    const result = await runOneReview();
    if (!result) break;
    report(result);
    if (process.exitCode) break;
    processed += 1;
  }
  console.log(`Processed ${processed} secondary review jobs.`);
}

main().catch((error) => {
  const configuredFailure = error instanceof ReviewFailure || error.code === 'server_configuration';
  report({
    claimed: configuredFailure ? false : null, applied: configuredFailure ? false : null, providerDecision: 'not_run',
    failure: error instanceof ReviewFailure ? error.diagnostic
      : configuredFailure ? new ReviewFailure('worker_configuration', 'configuration').diagnostic
        : new ReviewFailure('worker_failure', 'runner').diagnostic,
  });
});

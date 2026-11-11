(function (global) {
  'use strict';

  let configPromise;
  let clientPromise;

  async function getRuntimeConfig() {
    if (!configPromise) {
      configPromise = fetch('/api/resident?resource=config', { headers: { Accept: 'application/json' } })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Supabase runtime configuration failed (${response.status}).`);
          const config = await response.json();
          const keys = Object.keys(config).sort();
          if (keys.join(',') !== 'SUPABASE_ANON_KEY,SUPABASE_URL'
            || typeof config.SUPABASE_URL !== 'string'
            || typeof config.SUPABASE_ANON_KEY !== 'string') {
            throw new Error('Supabase runtime configuration is invalid.');
          }
          return Object.freeze(config);
        });
      configPromise.catch(() => { configPromise = undefined; });
    }
    return configPromise;
  }

  async function getClient() {
    if (!clientPromise) {
      clientPromise = getRuntimeConfig().then((config) => {
        if (!global.supabase?.createClient) throw new Error('Supabase browser library is unavailable.');
        return global.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
      });
      clientPromise.catch(() => { clientPromise = undefined; });
    }
    return clientPromise;
  }

  global.WatchtowerSupabase = Object.freeze({ getClient });
})(window);

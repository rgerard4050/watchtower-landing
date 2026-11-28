(() => {
  const config = window.WatchtowerRuntimeConfig;
  const loginUrl = new URL('/operator-login.html', location.origin);
  loginUrl.searchParams.set('next', location.href);
  document.documentElement.style.visibility = 'hidden';

  function unavailable(message) {
    const render = () => {
      const status = document.createElement('main');
      status.textContent = message;
      const home = document.createElement('a');
      home.href = '/';
      home.textContent = ' Home';
      status.append(home);
      document.body.replaceChildren(status);
      document.documentElement.style.visibility = 'visible';
    };
    if (document.body) render();
    else document.addEventListener('DOMContentLoaded', render, { once: true });
    return false;
  }

  let client;
  window.watchtowerOperatorReady = (async () => {
    if (window.WatchtowerSupabase) client = await window.WatchtowerSupabase.getClient();
    else if (window.supabase && config?.SUPABASE_URL && config.SUPABASE_ANON_KEY) {
      client = window.watchtowerAuth || window.supabase.createClient(config.SUPABASE_URL, config.SUPABASE_ANON_KEY);
    } else return unavailable('Operator sign-in configuration is unavailable.');
    window.watchtowerAuth = client;
    const { data, error } = await client.auth.getSession();
    if (error || !data?.session) {
      location.replace(loginUrl.href);
      return false;
    }
    const response = await fetch('/api/marketplace?resource=recovery', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.session.access_token },
      body: JSON.stringify({ action: 'authorize' }),
    });
    if (response.status === 401) {
      location.replace(loginUrl.href);
      return false;
    }
    if (!response.ok) return unavailable(response.status === 403 ? 'Operator access is required.' : 'Operator authorization is unavailable.');
    const result = await response.json();
    if (!result.operator?.id) return unavailable('Operator authorization is unavailable.');
    window.watchtowerOperatorIdentity = Object.freeze(result.operator);
    client.auth.onAuthStateChange?.((_event, updated) => {
      if (updated?.user?.id !== result.operator.id) location.replace(loginUrl.href);
    });
    document.documentElement.style.visibility = 'visible';
    return true;
  })().catch(() => unavailable('Operator authorization is unavailable.'));

  window.watchtowerSignOut = async () => {
    await client?.auth.signOut();
    location.replace('/');
  };
})();

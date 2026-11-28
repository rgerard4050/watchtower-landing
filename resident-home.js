(() => {
  const element = (id) => document.getElementById(id);
  const account = element('accountView');
  const wallet = element('walletDetails');
  const signOut = element('signOutButton');
  const driver = element('driverNavLink');
  let client;
  let residentId;
  let revision = 0;
  let channel;
  let poll;
  let activeRequest = 0;

  function clearAccount(message, canSignIn) {
    revision += 1;
    clearInterval(poll);
    element('resident-activity-panel').hidden = true;
    element('resident-activity-list').replaceChildren();
    element('resident-activity-unread').textContent = '';
    residentId = null;
    wallet.open = false;
    wallet.hidden = true;
    if (channel) client.removeChannel(channel);
    channel = undefined;
    account.style.display = 'none';
    element('userName').textContent = 'neighbor';
    element('walletId').textContent = '—';
    element('wtwrBalance').textContent = '—';
    element('wallet-estimated').textContent = 'Unavailable';
    element('wallet-awaiting').textContent = 'Unavailable';
    signOut.hidden = true;
    driver.hidden = true;
    element('accountStatus').textContent = message;
    element('signInLink').hidden = !canSignIn;
    element('loadingState').hidden = false;
  }

  function renderBalance(value) {
    const balance = Number(value ?? 0);
    element('wtwrBalance').textContent = Number.isFinite(balance) ? balance.toFixed(2) : '—';
  }

  async function loadRecoveryOverview(current) {
    try {
      const { data, error } = await client.rpc('resident_collection_history');
      if (current !== revision || error || !Array.isArray(data)) return;
      const active = ['DRAFT', 'READY_TO_STAGE', 'open'];
      const format = (collections) => {
        if (!collections.length) return 'No collections';
        const cents = collections.map(({ estimatedResidentDollars: value }) => {
          return value == null || value === '' ? null : Math.round(Number(value) * 100);
        });
        const known = cents.filter((amount) => Number.isSafeInteger(amount) && amount >= 0);
        const missing = cents.length - known.length;
        if (!known.length) return 'Unavailable';
        const sum = known.reduce((total, amount) => total + amount, 0);
        if (!Number.isSafeInteger(sum)) return 'Unavailable';
        return `$${(sum / 100).toFixed(2)}${missing ? ` · ${missing} with no estimate` : ''}`;
      };
      element('wallet-estimated').textContent = format(data.filter(({ status }) => active.includes(status)));
      element('wallet-awaiting').textContent = format(data.filter(({ status }) => ['STAGED_LOCKED', 'staged'].includes(status)));
    } catch { /* Keep unavailable during a failed authorized read. */ }
  }

  async function loadActivity(current) {
    if (document.visibilityState === 'hidden' || current !== revision || !residentId) return;
    const requestId = ++activeRequest;
    const panel = element('resident-activity-panel');
    const root = element('resident-activity-list');
    const sameSession = () => current === revision && requestId === activeRequest;
    try {
      const { data: { session } } = await client.auth.getSession();
      if (!sameSession() || session?.user?.id !== residentId || !session.access_token) return;
      const view = window.WatchtowerResidentActivity;
      const data = await view.request(session.access_token, '');
      if (!sameSession() || !data.enabled) return;
      view.render(root, data.activity, session.access_token, () => loadActivity(current));
      const count = data.activity.filter((entry) => entry.unread).length;
      element('resident-activity-unread').textContent = count ? `${count} unread ${count === 1 ? 'update' : 'updates'}` : '';
      panel.hidden = false;
    } catch (error) {
      if (sameSession() && !panel.hidden) root.textContent = error.message;
    }
  }

  signOut.addEventListener('click', async () => {
    signOut.disabled = true;
    try {
      const { error } = await client.auth.signOut();
      if (error) throw error;
      clearAccount('Signed out.', true);
    } catch {
      clearAccount('Could not sign out. Refresh and try again.', true);
    } finally {
      signOut.disabled = false;
    }
  });

  async function initialize() {
    try {
      client = await window.WatchtowerSupabase.getClient();
      client.auth.onAuthStateChange((event, session) => {
        if (event === 'SIGNED_OUT' || (residentId && session?.user?.id !== residentId)) {
          clearAccount('Your Resident session ended or changed. Sign in again.', true);
        }
      });
      const current = revision;
      const { data: { user }, error } = await client.auth.getUser();
      if (current !== revision) return;
      if (error || !user) {
        clearAccount('Sign in to open your Resident home.', true);
        return;
      }
      residentId = user.id;
      const [profile, privilege] = await Promise.all([
        client.from('residents').select('id,name,wallet_id,subscriber,wtwr_balance').eq('user_id', residentId).maybeSingle(),
        client.from('drivers').select('verification_status').eq('user_id', residentId).maybeSingle(),
      ]);
      if (current !== revision) return;
      const resident = profile.data;
      element('userName').textContent = resident?.name?.trim().split(/\s+/)[0] || user.email?.split('@')[0] || 'neighbor';
      element('subBadge').textContent = resident?.subscriber ? 'DRIVEWAY SUBSCRIBER' : 'PERSONAL / RESIDENT';
      driver.hidden = privilege.error || privilege.data?.verification_status !== 'verified';
      element('loadingState').hidden = true;
      account.style.display = 'block';
      signOut.hidden = false;
      void loadRecoveryOverview(current);
      void loadActivity(current);
      poll = setInterval(() => void loadActivity(current), 30_000);
      if (!profile.error && resident?.wallet_id) {
        element('walletId').textContent = resident.wallet_id;
        renderBalance(resident.wtwr_balance);
        wallet.hidden = false;
        channel = client.channel('resident-balance').on('postgres_changes', {
          event: 'UPDATE', schema: 'public', table: 'residents', filter: `id=eq.${resident.id}`,
        }, ({ new: row }) => {
          if (current === revision) renderBalance(row.wtwr_balance);
        }).subscribe();
      }
    } catch {
      clearAccount('Resident home is unavailable. Refresh to try again.', false);
    }
  }

  document.addEventListener('visibilitychange', () => void loadActivity(revision));
  initialize();
})();

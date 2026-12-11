(() => {
  const statuses = ['PENDING', 'CLAIMED', 'EN_ROUTE', 'ARRIVED', 'PICKUP_VERIFIED', 'SCANNING', 'INTAKE', 'PASSPORT', 'MARKETPLACE', 'COMPLETED', 'CANCELLED'];
  const set = (id, value) => {
    const node = document.getElementById(id);
    if (node) node.textContent = value;
  };
  const formatEvent = (event) => `Job #${event.job_id} · ${event.event_type.replaceAll('_', ' ')} · ${new Date(event.created_at).toLocaleString()}`;

  async function readCount(status) {
    let query = window.watchtowerAuth.from('jobs').select('id', { count: 'exact', head: true });
    if (status) query = query.eq('status', status);
    try {
      const { count, error } = await query;
      return { count, error };
    } catch (error) {
      return { error };
    }
  }

  async function readActivity() {
    try {
      const { data, error } = await window.watchtowerAuth.from('job_events')
        .select('id,job_id,event_type,created_at')
        .order('created_at', { ascending: false })
        .limit(10);
      return { data, error };
    } catch (error) {
      return { error };
    }
  }

  function renderActivity(result) {
    const feed = document.getElementById('activityFeed');
    feed.replaceChildren();
    if (result.error || !Array.isArray(result.data)) {
      const item = document.createElement('li');
      item.textContent = `Canonical job activity unavailable: ${result.error?.message || 'invalid response'}`;
      feed.append(item);
      return false;
    }
    if (!result.data.length) {
      const item = document.createElement('li');
      item.textContent = 'No canonical job events recorded.';
      feed.append(item);
      return true;
    }
    for (const event of result.data) {
      const item = document.createElement('li');
      item.textContent = formatEvent(event);
      feed.append(item);
    }
    return true;
  }

  async function refresh() {
    const [total, pickups, activity] = await Promise.all([
      readCount(),
      readCount('PICKUP_VERIFIED'),
      readActivity(),
    ]);
    set('statJobs', total.error || !Number.isSafeInteger(total.count) ? 'Unavailable' : String(total.count));
    set('statJobsSub', total.error ? `Canonical jobs unavailable: ${total.error.message}` : 'Authoritative rows in public.jobs');
    set('statVerifiedPickups', pickups.error || !Number.isSafeInteger(pickups.count) ? 'Unavailable' : String(pickups.count));
    set('statVerifiedPickupsSub', pickups.error ? `Verified pickup count unavailable: ${pickups.error.message}` : 'Canonical jobs with status PICKUP_VERIFIED');
    set('statActiveLoads', 'Unavailable');
    set('statActiveLoadsSub', 'No authoritative Active Load custody relation; verified pickup is separate.');
    set('statValue', 'Unavailable');
    set('statValueSub', 'No supported network valuation aggregate is connected.');
    set('statToday', 'Unavailable');
    set('statTodaySub', 'No authoritative canonical intake metric is connected.');
    set('statDispatch', 'Unavailable');
    set('statDispatchSub', 'Dispatch data is not configured in this release.');
    const activityReady = renderActivity(activity);
    set('dbStatus', total.error || pickups.error ? 'Canonical jobs unavailable'
      : activityReady ? 'Canonical jobs connected' : 'Jobs connected · activity unavailable');
    set('clock', new Date().toLocaleString());
    set('lastRefresh', 'Checked at ' + new Date().toLocaleTimeString());
  }

  window.watchtowerOperatorReady?.then((ready) => {
    if (!ready) return;
    void refresh();
    setInterval(() => { void refresh(); }, 30000);
  });
})();

// Read only the existing custody relation with the signed-in client's RLS scope.
// A missing relation is unknown, never a count inferred from PICKUP_VERIFIED.
window.watchtowerActiveLoadCount = (() => {
  let missing = false;
  return async function activeLoadCount(client, driverId) {
    if (missing || (driverId !== undefined && !driverId)) return null;
    try {
      let query = client.from('driver_active_loads')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'ACTIVE');
      if (driverId !== undefined) query = query.eq('driver_user_id', driverId);
      const { count, error, status } = await query;
      if (status === 404 || ['PGRST205', '42P01'].includes(error?.code)) missing = true;
      if (missing || error || status >= 400 || !Number.isSafeInteger(count) || count < 0) return null;
      return count;
    } catch {
      return null;
    }
  };
})();

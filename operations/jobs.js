const sb = window.watchtowerAuth;

// Mirrors job.html's STATE_LABELS -- same vocabulary, same order, so an
// operator reading this dashboard and a driver reading job.html never see
// two different names for the same status.
const STATUS_ORDER = [
  'PENDING', 'CLAIMED', 'EN_ROUTE', 'ARRIVED', 'PICKUP_VERIFIED', 'SCANNING', 'INTAKE',
  'PASSPORT', 'MARKETPLACE', 'COMPLETED', 'CANCELLED',
];
const STATE_LABELS = {
  PENDING: 'Waiting to be claimed', CLAIMED: 'Claimed', EN_ROUTE: 'On the way', ARRIVED: 'Arrived',
  PICKUP_VERIFIED: 'Driver pickup evidence verified; check Active Loads separately',
  SCANNING: 'Scanning material', INTAKE: 'Logged at intake', PASSPORT: 'Passport generated',
  MARKETPLACE: 'Listed for sale', COMPLETED: 'Completed', CANCELLED: 'Cancelled',
};
const PAGE_SIZE = 25;
let currentPage = 0;
let currentFilter = 'ALL';
let currentSort = 'newest';

function esc(s) { return s == null ? '' : String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmtDateTime(iso) { return iso ? new Date(iso).toLocaleString() : '—'; }
function fmtDuration(intervalStr) {
  // Postgres interval text, e.g. "2 days 03:14:07" or "03:14:07" -- show the coarsest unit only.
  if (!intervalStr) return '—';
  const dayMatch = intervalStr.match(/(\d+)\s+days?/);
  if (dayMatch) return dayMatch[1] + 'd';
  const hmMatch = intervalStr.match(/^(\d+):(\d+):/);
  if (hmMatch) return hmMatch[1] + 'h';
  return intervalStr;
}
function statusBadge(status) {
  const toneMap = {
    PENDING: 'border-slate-600 text-slate-300', CLAIMED: 'border-sky-500/50 text-sky-300',
    EN_ROUTE: 'border-sky-500/50 text-sky-300', ARRIVED: 'border-amber-500/50 text-amber-300',
    PICKUP_VERIFIED: 'border-emerald-500/50 text-emerald-300',
    SCANNING: 'border-amber-500/50 text-amber-300', INTAKE: 'border-emerald-500/50 text-emerald-300',
    PASSPORT: 'border-emerald-500/50 text-emerald-300', MARKETPLACE: 'border-violet-500/50 text-violet-300',
    COMPLETED: 'border-emerald-500/70 text-emerald-300', CANCELLED: 'border-rose-500/50 text-rose-300',
  };
  return `<span class="rounded-full border ${toneMap[status] || 'border-slate-600 text-slate-300'} px-2 py-0.5 text-xs uppercase tracking-wide">${esc(status)}</span>`;
}

async function loadExceptions() {
  const el = document.getElementById('exceptionsList');
  if (!el) return;
  el.textContent = 'Unavailable: no authoritative job exception source is connected.';
}

function sortJobsClientSide(rows) {
  const sorted = rows.slice();
  if (currentSort === 'oldest') {
    sorted.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
  } else if (currentSort === 'status') {
    sorted.sort((a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status));
  } else {
    sorted.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
  }
  return sorted;
}

async function loadJobs() {
  const tbody = document.getElementById('jobsTable');
  const pageLabel = document.getElementById('pageLabel');
  if (!tbody) return;
  tbody.innerHTML = '<tr><td colspan="7" class="py-4 text-slate-500">Loading…</td></tr>';

  let query = sb.from('jobs').select('id,status,source_type,scan_id,driver_id,created_at,pickup_verified_at', { count: 'exact' });
  if (currentFilter !== 'ALL') query = query.eq('status', currentFilter);
  query = query.order('created_at', { ascending: currentSort === 'oldest' });
  const from = currentPage * PAGE_SIZE;
  query = query.range(from, from + PAGE_SIZE - 1);

  const { data, error, count } = await query;
  if (error) {
    tbody.innerHTML = `<tr><td colspan="7" class="py-4 text-rose-400">${esc(error.message)}</td></tr>`;
    return;
  }
  const rows = sortJobsClientSide(data || []);
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="9" class="py-6 text-center text-slate-500">No jobs match this filter.</td></tr>';
  } else {
    tbody.innerHTML = rows.map((j) => `
      <tr class="border-b border-slate-800/60 hover:bg-slate-900/50">
        <td class="py-2 pr-4"><a class="text-emerald-400 hover:underline" href="../job.html?job=${j.id}">#${j.id}</a></td>
        <td class="py-2 pr-4">${statusBadge(j.status)}<div class="mt-1 text-xs text-slate-500">${esc(STATE_LABELS[j.status] || '')}</div></td>
        <td class="py-2 pr-4">${esc(j.source_type)}</td>
        <td class="py-2 pr-4 text-xs">${esc(j.scan_id || '—')}</td>
        <td class="py-2 pr-4 text-xs">${j.driver_id ? esc(j.driver_id.slice(0, 8)) + '…' : '—'}</td>
        <td class="py-2 pr-4 text-xs text-slate-400">${fmtDateTime(j.created_at)}</td>
        <td class="py-2 pr-4 text-xs">${fmtDateTime(j.pickup_verified_at)}</td>
      </tr>
    `).join('');
  }

  const totalPages = Number.isSafeInteger(count) ? Math.max(1, Math.ceil(count / PAGE_SIZE)) : 1;
  if (pageLabel) pageLabel.textContent = `Page ${currentPage + 1} of ${totalPages} (${count ?? rows.length} job${count === 1 ? '' : 's'})`;
  const prevBtn = document.getElementById('prevPageBtn');
  const nextBtn = document.getElementById('nextPageBtn');
  if (prevBtn) prevBtn.disabled = currentPage === 0;
  if (nextBtn) nextBtn.disabled = currentPage + 1 >= totalPages;
}

async function refreshAll() {
  await Promise.all([loadExceptions(), loadJobs()]);
}

function initJobsDashboard() {
  document.getElementById('statusFilter').addEventListener('change', (e) => {
    currentFilter = e.target.value;
    currentPage = 0;
    loadJobs();
  });
  document.getElementById('sortSelect').addEventListener('change', (e) => {
    currentSort = e.target.value;
    currentPage = 0;
    loadJobs();
  });
  document.getElementById('refreshBtn').addEventListener('click', refreshAll);
  document.getElementById('prevPageBtn').addEventListener('click', () => { if (currentPage > 0) { currentPage -= 1; loadJobs(); } });
  document.getElementById('nextPageBtn').addEventListener('click', () => { currentPage += 1; loadJobs(); });

  refreshAll();
  setInterval(refreshAll, 20000);
}

document.addEventListener('DOMContentLoaded', () => {
  if (!window.watchtowerOperatorReady) return;
  window.watchtowerOperatorReady.then((isOperator) => {
    if (isOperator) initJobsDashboard();
  });
});

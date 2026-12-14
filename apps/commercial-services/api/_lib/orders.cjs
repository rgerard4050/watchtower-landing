const PRICES = Object.freeze({
  'OAS-SVC-049-AUD': 4900,
  'OAS-SVC-099-WBR': 9900,
  'OAS-SVC-149-VBI': 14900,
  'OAS-SVC-299-BAR': 29900
});
const ACTIONS = {
  quote: ['requested','quoted'],
  record_approval: ['quoted','approved'],
  record_invoice: ['approved','invoiced'],
  verify_payment: ['invoiced','paid'],
  start: ['paid','fulfilling'],
  verify_delivery: ['fulfilling','verified'],
  deliver: ['verified','delivered']
};
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function bounded(value, max, min = 1) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max)
    throw new HttpError(400, 'Check the required fields and length limits.');
  return value.trim();
}

function intake(body) {
  if (!UUID.test(body.id) || !Object.hasOwn(PRICES, body.sku) || body.confirm !== true)
    throw new HttpError(400, 'Choose a service and confirm the scope terms.');
  const contact = bounded(body.email, 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contact)) throw new HttpError(400, 'Enter a valid email.');
  return {
    id: body.id, sku: body.sku,
    intake: {
      business: bounded(body.business, 160), name: bounded(body.name, 120), email: contact,
      scope: bounded(body.scope, 3000, 10), target: bounded(body.target || '', 500, 0),
      scope_terms_confirmed: true
    },
    history: [{ state: 'requested', at: new Date().toISOString(), actor: 'customer' }]
  };
}

function transition(order, body, user, at = new Date().toISOString()) {
  const path = Object.hasOwn(ACTIONS, body.action) && ACTIONS[body.action];
  if (!path || path[0] !== order.state || body.version !== order.version)
    throw new HttpError(409, 'The order changed or that transition is unavailable.');
  const detail = bounded(body.detail, 2000, 5);
  const next = {
    state: path[1], version: order.version + 1,
    history: [...order.history, { state: path[1], detail, actor: user, at }]
  };
  if (body.action === 'quote') next.quote = { scope: detail, amount_cents: PRICES[order.sku], currency: 'USD', issued_at: at };
  if (body.action === 'verify_payment') {
    const invoice = order.history.find(entry => entry.state === 'invoiced');
    if (!invoice || !order.quote || order.quote.currency !== 'USD' ||
        order.quote.amount_cents !== PRICES[order.sku] || body.amount_cents !== order.quote.amount_cents ||
        body.currency !== 'USD' || body.invoice !== invoice.detail || body.confirmed !== true ||
        detail === invoice.detail) {
      throw new HttpError(400, 'Match the invoice and full USD amount to a separate verified settlement reference.');
    }
    Object.assign(next.history.at(-1), {invoice: invoice.detail, amount_cents: body.amount_cents, currency:'USD', checked_by_operator:true});
  }
  return next;
}


function readAuditRequest(text) {
  if (typeof text !== 'string' || text.length>4096) throw new HttpError(400,'Paste only the original request.');
  const lines=text.trim().split(/\r?\n/);
  if (lines.length!==9 || lines[0]!=='Please quote the $49 website audit.' ||
      lines[8]!=='I can authorize this review and will approve a written quote before invoicing.')
    throw new HttpError(400,'Paste the nine lines from the original request, without email signatures.');
  const [id,business,target,name,email,goal,notes]=['Reference','Business','Website','Contact','Reply','Goal','Notes'].map((label,index)=>{
    const prefix=label+': ';
    if(!lines[index+1].startsWith(prefix)) throw new HttpError(400,'Check the request labels.');
    return lines[index+1].slice(prefix.length).trim();
  });
  let url;
  try {url=new URL(target)} catch {}
  if (!url || !['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !url.hostname.includes('.'))
    throw new HttpError(400,'Check the public website address.');
  const request={id,business,target:url.href,name,email,scope:'Goal: '+bounded(goal,100)+'\nNotes: '+bounded(notes,360,0),sku:'OAS-SVC-049-AUD',confirm:true};
  intake(request);
  return request;
}
module.exports={PRICES,ACTIONS,UUID,HttpError,bounded,intake,transition,readAuditRequest};

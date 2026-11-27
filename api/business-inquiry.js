'use strict';

const { getSupabaseConfig } = require('../server/supabase-config');

const fieldLimits = { business: 120, name: 120, email: 254, location: 120, details: 2000 };
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function inquiryStore() {
  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = getSupabaseConfig();
  const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY };
  if (!SUPABASE_SERVICE_ROLE_KEY.startsWith('sb_secret_')) {
    headers.Authorization = `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`;
  }
  return { url: `${SUPABASE_URL}/rest/v1/commercial_material_inquiries`, headers };
}

module.exports = async function businessInquiry(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'HEAD') {
    try {
      const { url, headers } = inquiryStore();
      const response = await fetch(`${url}?select=id&limit=0`, {
        method: 'HEAD', headers, signal: AbortSignal.timeout(5000),
      });
      return res.status(response.ok ? 204 : 503).end();
    } catch {
      return res.status(503).end();
    }
  }
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'HEAD, POST');
    return res.status(405).json({ error: 'Method not allowed.' });
  }
  if (req.headers.origin !== `https://${req.headers.host}`) {
    return res.status(403).json({ error: 'Send the inquiry from the Watchtower business page.' });
  }

  const input = req.body;
  if (!input || typeof input !== 'object' || Array.isArray(input) || !requestIdPattern.test(input.requestId ?? '')) {
    return res.status(400).json({ error: 'Check the inquiry fields and try again.' });
  }
  if (input.website) return res.status(400).json({ error: 'Check the inquiry fields and try again.' });

  const inquiry = { id: input.requestId };
  for (const [field, limit] of Object.entries(fieldLimits)) {
    const value = typeof input[field] === 'string' ? input[field].trim() : '';
    if (!value || value.length > limit) {
      return res.status(400).json({ error: 'Complete all inquiry fields and check their length.' });
    }
    inquiry[field] = value;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(inquiry.email)) {
    return res.status(400).json({ error: 'Enter a valid business email address.' });
  }

  try {
    const { url, headers } = inquiryStore();
    headers['Content-Type'] = 'application/json';
    headers.Prefer = 'resolution=ignore-duplicates,return=minimal';
    const response = await fetch(`${url}?on_conflict=id`, {
      method: 'POST', headers, body: JSON.stringify(inquiry), signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error('Inquiry storage unavailable.');
    return res.status(202).json({ received: true });
  } catch {
    return res.status(503).json({ error: 'Could not save your inquiry. Try again or contact Watchtower by email.' });
  }
};

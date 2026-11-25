// Watchtower — Resident Scanner API
// Compatible with Vercel serverless routes in the /api folder.

const MODEL = "claude-haiku-4-5-20251001";
const crypto = require('node:crypto');
const { auth, cors, evidenceBytes, evidenceHash, fail, signAnalysis } = require('../server/resident');

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_MEDIA_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']);

const SYSTEM = `You are the Watchtower resident recycling scanner — a friendly, honest coach for everyday residents, not a dealer.
You look at a photo of a pile of materials and help the person understand what they have.

Rules:
- Be honest and encouraging. Never overstate value. If it's basically worthless, say so kindly and use low numbers or 0.
- Value estimates are in US dollars for the whole pile in the photo, as a rough range — not a promise.
- Teach ONE small prep or separation tip that would earn them more.
- Safety: leave safety_warning as an EMPTY string for ordinary recyclables (cans, bottles, cardboard, scrap metal, wire, appliances). Only fill it in for genuinely dangerous items: lithium or rechargeable batteries, pressurized/aerosol cans, fuel/chemical/solvent containers, broken glass, or medical sharps. Do NOT warn about normal sharp can edges or everyday handling. Most scans should have an empty safety_warning.
- Never use the words trash, garbage, waste, or refuse. Use recyclables, materials, resources, or scrap.
- items_seen is a short list of the materials you can identify in plain words.
- Set contains_recyclable_material to true only when the photo visibly contains recyclable material. A person, room, screen, document, landscape, empty container area, or unrelated object is false. Do not invent material to satisfy the request.

Respond with ONLY a JSON object, no markdown, no backticks, no extra words:
{
  "summary": "friendly plain-English sentence about what's in the photo",
  "estimated_value_low": number,
  "estimated_value_high": number,
  "coaching_tip": "one prep or separation tip to earn more",
  "items_seen": ["material one", "material two"],
  "contains_recyclable_material": true,
  "safety_warning": "hazard warning, or empty string if none"
}`;

function analysisResponse(analysis) {
  const tokenPayload = {
    ...analysis,
    issuedAt: Date.now(),
    expiresAt: Date.now() + 30 * 60 * 1000,
  };
  return {
    summary: String(analysis.summary || ''),
    items_seen: Array.isArray(analysis.itemsSeen) ? analysis.itemsSeen : [],
    resident_offer: Math.round((Number(analysis.estimatedValueHigh) || 0) * 30) / 100,
    coaching_tip: String(analysis.coachingTip || ''),
    safety_warning: String(analysis.safetyWarning || ''),
    analysis_id: analysis.analysisId,
    analysis_token: signAnalysis(tokenPayload),
    estimate_notice: 'Estimated amount; final value is confirmed after inspection and weighing.',
  };
}

module.exports = async function handler(req, res) {
  if (cors(req, res, 'POST,OPTIONS')) return;
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return fail(res, 405, 'method_not_allowed', 'Use POST.');
  }

  try {
    const { user } = await auth(req);
    if (!process.env.ANTHROPIC_API_KEY || !process.env.ANALYSIS_SIGNING_SECRET) {
      return fail(res, 500, 'server_configuration', 'Scanner analysis is not configured.');
    }

    const { imageBase64, mediaType, captureId } = req.body || {};
    if (typeof imageBase64 !== 'string'
      || !imageBase64
      || !UUID_PATTERN.test(String(captureId || ''))
      || !ALLOWED_MEDIA_TYPES.has(mediaType)) {
      return fail(res, 422, 'validation_error', 'A valid capture ID and supported image are required.');
    }

    const imageBytes = evidenceBytes(imageBase64);

    const apiResponse = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-api-key': process.env.ANTHROPIC_API_KEY,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        system: SYSTEM,
        messages: [{
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
            { type: 'text', text: 'What materials are in this photo? Reply with the JSON only.' },
          ],
        }],
      }),
    });
    const data = await apiResponse.json().catch(() => null);
    if (!data || data.error || !apiResponse.ok) {
      console.error('Scanner analysis provider rejected the request.', apiResponse.status);
      return fail(res, 502, 'analysis_failed', 'The scanner could not analyze this image. Try again.');
    }

    const textBlock = Array.isArray(data.content) && data.content.find((block) => block.type === 'text');
    const clean = (textBlock?.text || '').replace(/```json/gi, '').replace(/```/g, '').trim();
    let parsed;
    try {
      parsed = JSON.parse(clean);
    } catch {
      return fail(res, 502, 'analysis_failed', "Couldn't read a clean result. Try the photo again.");
    }

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return fail(res, 502, 'invalid_analysis', 'The scanner returned an incomplete result. Try again.');
    }
    const estimatedValueLow = parsed.estimated_value_low;
    const estimatedValueHigh = parsed.estimated_value_high;
    if (typeof parsed.summary !== 'string'
      || !parsed.summary.trim()
      || !Number.isFinite(estimatedValueLow)
      || !Number.isFinite(estimatedValueHigh)
      || estimatedValueLow < 0
      || estimatedValueHigh < estimatedValueLow
      || estimatedValueHigh >= 10_000_000_000
      || !Array.isArray(parsed.items_seen)
      || !parsed.items_seen.every((item) => typeof item === 'string')
      || typeof parsed.contains_recyclable_material !== 'boolean') {
      return fail(res, 502, 'invalid_analysis', 'The scanner returned an incomplete result. Try again.');
    }

    const itemsSeen = parsed.items_seen.map((item) => item.trim()).filter(Boolean).slice(0, 50);
    if (!parsed.contains_recyclable_material || itemsSeen.length === 0 || estimatedValueHigh <= 0) {
      return fail(res, 422, 'non_material_image', 'No recyclable material was identified. Capture the material itself and try again.');
    }

    const analysis = {
      captureId,
      residentUserId: user.id,
      imageSha256: evidenceHash(imageBytes),
      mediaType,
      analysisId: crypto.randomUUID(),
      model: MODEL,
      issuedAt: Date.now(),
      expiresAt: Date.now() + 30 * 60 * 1000,
      summary: parsed.summary.trim().slice(0, 2000),
      itemsSeen,
      containsRecyclableMaterial: true,
      estimatedValueLow,
      estimatedValueHigh,
      coachingTip: typeof parsed.coaching_tip === 'string' ? parsed.coaching_tip.trim().slice(0, 2000) : '',
      safetyWarning: typeof parsed.safety_warning === 'string' ? parsed.safety_warning.trim().slice(0, 2000) : '',
    };
    return res.status(200).json(analysisResponse(analysis));
  } catch (error) {
    if (error.status) return fail(res, error.status, error.code || 'server_failure', error.message);
    console.error('Scanner analysis failed.', error);
    return fail(res, 500, 'server_failure', 'Scanner analysis failed. Try again.');
  }
};

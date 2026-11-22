const MODEL = 'claude-haiku-4-5-20251001';

const SYSTEM = `You verify fresh Driver pickup evidence for Watchtower.
Determine whether the image shows recyclable material being collected at a pickup location.
Be conservative: an empty location, unrelated object, screenshot, person-only photo, or image
without recognizable material must fail. Return only JSON:
{"looks_like_staged_material":true,"note":"short factual description"}`;

async function verifyPickupImage(imageBase64, mediaType = 'image/jpeg') {
  if (!process.env.ANTHROPIC_API_KEY) {
    const error = new Error('Pickup verification is not configured.');
    error.status = 503;
    throw error;
  }

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: 300,
      system: SYSTEM,
      messages: [{ role: 'user', content: [
        { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
        { type: 'text', text: 'Verify this fresh Driver pickup evidence.' },
      ] }],
    }),
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.error) {
    const error = new Error(data.error?.message || 'Pickup verification service failed.');
    error.status = 502;
    throw error;
  }

  const raw = (data.content || []).filter((block) => block.type === 'text').map((block) => block.text).join('\n');
  let result;
  try {
    result = JSON.parse(raw.replace(/```json/gi, '').replace(/```/g, '').trim());
  } catch {
    const error = new Error('Pickup verification returned an invalid result.');
    error.status = 502;
    throw error;
  }
  if (typeof result.looks_like_staged_material !== 'boolean' || typeof result.note !== 'string') {
    const error = new Error('Pickup verification returned an incomplete result.');
    error.status = 502;
    throw error;
  }
  return { ...result, model: MODEL, verified_at: new Date().toISOString() };
}

module.exports = { MODEL, verifyPickupImage };

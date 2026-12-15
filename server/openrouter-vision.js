'use strict';

const MODEL = 'openrouter/free';
const TIMEOUT_MS = 7000;

async function analyzeWithOpenRouter({ images, prompt, schema, task, model = process.env.SCANNER_VISION_MODEL?.trim() || MODEL,
  zeroDataRetention = false, maxTokens = 1400, timeoutMs = TIMEOUT_MS }) {
  if (process.env.VERCEL_ENV !== 'preview' || !process.env.OPENROUTER_API_KEY) {
    throw Object.assign(new Error('OpenRouter Preview configuration is required.'), {
      status: 503,
      code: 'vision_configuration_missing',
    });
  }
  const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model,
      max_tokens: maxTokens,
      temperature: 0,
      provider: { allow_fallbacks: false, require_parameters: true, data_collection: 'deny',
        ...(zeroDataRetention ? { zdr: true } : {}) },
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: `${prompt}\nReturn only valid JSON matching this schema:\n${JSON.stringify(schema)}` },
        {
          role: 'user',
          content: [
            ...images.flatMap((image) => {
              const photo = { type: 'image_url', image_url: { url: `data:image/jpeg;base64,${image.base64 ?? image}` } };
              return image.label ? [{ type: 'text', text: image.label }, photo] : [photo];
            }),
            { type: 'text', text: task },
          ],
        },
      ],
    }),
  });
  const data = await response.json().catch(() => null);
  const choice = data?.choices?.[0];
  if (!response.ok || data?.error || choice?.finish_reason !== 'stop'
    || typeof choice?.message?.content !== 'string') {
    throw Object.assign(new Error('OpenRouter vision response is unavailable.'), {
      status: 502,
      code: 'analysis_failed',
    });
  }
  return {
    model,
    text: choice.message.content,
    usage: {
      input_tokens: data.usage?.prompt_tokens ?? null,
      output_tokens: data.usage?.completion_tokens ?? null,
    },
  };
}

module.exports = { analyzeWithOpenRouter, MODEL, TIMEOUT_MS };

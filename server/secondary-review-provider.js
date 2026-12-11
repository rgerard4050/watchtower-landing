'use strict';

const { createHash } = require('node:crypto');
const { schema, prompt, parseIdentification } = require('./asset-identification');
const { DEFAULT_MODEL, ReviewFailure, dependencyFailure, networkFailure, providerFailure, recordProviderResponse } = require('./secondary-review-diagnostics');

const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const SYNTHETIC_CAPTURE_ID = 'd5fbe004-30aa-41ae-9df8-73c1c8a9421b';
const SYNTHETIC_IMAGE_SHA256 = 'bd21607ea993563d69e19e435495bcca4deacbbf4c251fdc02796e7f27af1692';
const ANTHROPIC_API = 'https://api.anthropic.com/v1';
const GEMINI_API = 'https://generativelanguage.googleapis.com/v1beta';
const instructions = `${prompt} Independently check all photographs, including whether they depict the same asset. Compare alternative classifications privately. Ask for an additional view only when needed to resolve a material uncertainty.`;
const identificationRequest = 'Review the original asset evidence and any requested follow-up.';

function selectReviewProvider(captureId, env = process.env) {
  const name = env.WATCHTOWER_SECONDARY_REVIEW_PROVIDER?.trim().toLowerCase();
  if (name === 'gemini') {
    if (env.VERCEL_ENV !== 'preview' || env.SUPABASE_EXPECTED_PROJECT_REF !== 'mxfpeayghriqoctjzqlz'
      || env.WATCHTOWER_GEMINI_FREE_TIER_CONFIRMED !== 'true' || captureId !== SYNTHETIC_CAPTURE_ID) {
      throw new ReviewFailure('provider_data_policy', 'configuration');
    }
    if (!env.GEMINI_API_KEY?.trim()) throw new ReviewFailure('provider_authentication', 'configuration');
    return {
      name, model: GEMINI_MODEL, baseUrl: GEMINI_API,
      headers: { 'x-goog-api-key': env.GEMINI_API_KEY.trim() },
    };
  }
  if (name !== 'anthropic') throw new ReviewFailure('worker_configuration', 'configuration');
  if (!env.ANTHROPIC_API_KEY) throw new ReviewFailure('provider_authentication', 'configuration');
  return {
    name, model: env.ANTHROPIC_VISION_MODEL?.trim() || DEFAULT_MODEL, baseUrl: ANTHROPIC_API,
    headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
  };
}

function requireSyntheticReceipt(work) {
  const receipt = work.primary_receipt;
  if (receipt.imageSha256 !== SYNTHETIC_IMAGE_SHA256 || receipt.additionalImageSha256
    || receipt.additionalEvidenceObjectPath || work.followup_sha256) {
    throw new ReviewFailure('provider_data_policy', 'evidence_read');
  }
}

async function verifyReviewProvider(provider) {
  const { name, baseUrl, model, headers } = provider;
  const response = await fetch(`${baseUrl}/models/${encodeURIComponent(model)}`, {
    headers, redirect: 'error', signal: AbortSignal.timeout(15_000),
  });
  const data = response.ok ? await response.json() : null;
  const modelAvailable = name === 'gemini'
    ? data?.name === `models/${model}` && Array.isArray(data.supportedGenerationMethods)
      && data.supportedGenerationMethods.includes('generateContent')
    : data?.id === model;
  return { provider: name, model, authenticationHttp: response.status, modelAvailable };
}

function geminiPayload(photos) {
  const source = photos[0]?.source;
  if (photos.length !== 1 || source?.media_type !== 'image/jpeg' || typeof source.data !== 'string'
    || createHash('sha256').update(Buffer.from(source.data, 'base64')).digest('hex') !== SYNTHETIC_IMAGE_SHA256) {
    throw new ReviewFailure('provider_data_policy', 'provider_request');
  }
  return {
    systemInstruction: { parts: [{ text: instructions }] },
    contents: [{ role: 'user', parts: [
      { inlineData: { mimeType: 'image/jpeg', data: source.data } },
      { text: identificationRequest },
    ] }],
    generationConfig: { candidateCount: 1, maxOutputTokens: 1400, responseMimeType: 'application/json', responseJsonSchema: schema },
  };
}

function anthropicPayload(photos, model) {
  return {
    model, max_tokens: 1400, system: instructions,
    output_config: { format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: [...photos, { type: 'text', text: identificationRequest }] }],
  };
}

function matchesType(value, type) {
  switch (type) {
    case 'null': return value === null;
    case 'number': return Number.isFinite(value);
    case 'array': return Array.isArray(value);
    default: return typeof value === type;
  }
}

function matchesField(value, field) {
  if (field.enum) return field.enum.includes(value);
  if (![field.type].flat().some((type) => matchesType(value, type))) return false;
  return field.type !== 'array' || value.every((entry) => matchesField(entry, field.items));
}

function geminiIdentification(data) {
  const [candidate] = data?.candidates ?? [];
  if (data?.promptFeedback?.blockReason || candidate?.finishReason !== 'STOP' || data.candidates.length !== 1) return null;
  const parts = candidate.content?.parts?.filter((part) => !part.thought).map((part) => part.text) ?? [];
  if (!parts.length || parts.some((part) => typeof part !== 'string')) return null;
  const value = JSON.parse(parts.join(''));
  if (!value || typeof value !== 'object' || Object.keys(value).length !== schema.required.length
    || !schema.required.every((key) => Object.hasOwn(value, key) && matchesField(value[key], schema.properties[key]))) return null;
  return parseIdentification(value);
}

async function identifyReview(photos, provider, observation) {
  const { name, model, baseUrl, headers } = provider;
  const gemini = name === 'gemini';
  const payload = gemini ? geminiPayload(photos) : anthropicPayload(photos, model);
  const route = gemini ? `/models/${model}:generateContent` : '/messages';
  let response;
  try {
    response = await fetch(baseUrl + route, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers },
      redirect: 'error', signal: AbortSignal.timeout(25_000), body: JSON.stringify(payload),
    });
  } catch (error) {
    throw dependencyFailure(error, 'provider_request', 'invalid_payload');
  }
  let data;
  try {
    data = await response.json();
  } catch (error) {
    recordProviderResponse(observation, response, null, model, name);
    if (!response.ok) throw providerFailure(response, null, name);
    if (networkFailure(error)) throw new ReviewFailure('network', 'provider_response', true, response.status);
    throw new ReviewFailure('response_parsing', 'provider_response', false, response.status);
  }
  recordProviderResponse(observation, response, data, model, name);
  if (!response.ok) throw providerFailure(response, data, name);
  try {
    if (!data?.error && !['max_tokens', 'refusal'].includes(data?.stop_reason)) {
      const identification = gemini ? geminiIdentification(data)
        : parseIdentification(JSON.parse(data.content.find((block) => block.type === 'text')?.text));
      if (identification) return identification;
    }
  } catch {
    // The sanitized response metadata is already recorded.
  }
  throw new ReviewFailure('response_parsing', 'provider_response', false, response.status);
}

module.exports = { selectReviewProvider, requireSyntheticReceipt, verifyReviewProvider, identifyReview };

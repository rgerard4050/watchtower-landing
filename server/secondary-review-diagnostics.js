'use strict';

const DEFAULT_MODEL = 'claude-haiku-4-5-20251001';
const transientStatus = (status) => [408, 409, 425, 429].includes(status) || (status >= 500 && status < 600);
const networkFailure = (error) => ['AbortError', 'TimeoutError', 'TypeError'].includes(error?.name);

class ReviewFailure extends Error {
  constructor(category, phase, retryable = false, httpStatus) {
    super(category);
    this.diagnostic = { category, phase, retryable };
    if (Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599) {
      this.diagnostic.httpStatus = httpStatus;
    }
  }
}

function dependencyFailure(error, phase, category) {
  if (networkFailure(error)) return new ReviewFailure('network', phase, true);
  const { httpStatus, databaseCode } = error ?? {};
  const transactionRetry = ['40001', '40P01', '55P03'].includes(databaseCode);
  const rejected = ['22023', '23505', '42501', '55000'].includes(databaseCode);
  return new ReviewFailure(category, phase, transactionRetry || (!rejected && transientStatus(httpStatus)), httpStatus);
}

function providerFailure(response, data, provider = 'anthropic') {
  const { status } = response;
  const error = data?.error;
  if (provider === 'gemini' && (status === 429 || error?.status === 'RESOURCE_EXHAUSTED')) {
    return new ReviewFailure('rate_limit', 'provider_response', false, status);
  }
  const message = typeof error?.message === 'string' ? error.message.slice(0, 512) : '';
  const retryAllowed = response.headers.get('x-should-retry') !== 'false';
  const billing = error?.type === 'billing_error' || error?.details?.error_code === 'enforced_spend_limit_reached'
    || /\b(?:credit balance|insufficient (?:credits?|funds)|spend limit)\b/i.test(message)
    || (provider === 'gemini' && /\bbilling\b/i.test(message));
  const unavailableModel = error?.type === 'model_not_found'
    || /\bmodel\b.*\b(?:not found|not (?:available|supported)|retired)\b|\b(?:do not|don't) have access to (?:the )?model\b/i.test(message);
  let category = 'provider_request';
  let retryable = false;
  if (status === 402 || ([400, 403, 429].includes(status) && billing)) category = 'provider_billing';
  else if (status === 404 || ([400, 403].includes(status) && unavailableModel)) category = 'model_availability';
  else if ([401, 403].includes(status) || (provider === 'gemini' && Array.isArray(error?.details)
    && error.details.some((detail) => detail?.reason === 'API_KEY_INVALID'))) category = 'provider_authentication';
  else if (status === 429) {
    category = 'rate_limit';
    retryable = retryAllowed;
  } else if (status === 413 || ([400, 422].includes(status) && /\b(?:image|jpeg|png|webp|gif|base64)\b/i.test(message))) {
    category = 'image_processing';
  } else if ([400, 422].includes(status)) category = 'invalid_payload';
  else if (transientStatus(status)) {
    category = 'provider_unavailable';
    retryable = retryAllowed;
  }
  return new ReviewFailure(category, 'provider_response', retryable, status);
}

const safeRequestId = (value) => typeof value === 'string' && /^req_[A-Za-z0-9_-]{1,96}$/.test(value) ? value : null;
const safeGeminiId = (value) => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) && !value.startsWith('AIza') ? value : null;
const tokenCount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;

function recordProviderResponse(observation, response, data, requestedModel, provider = 'anthropic') {
  const gemini = provider === 'gemini';
  const requestId = gemini
    ? safeGeminiId(response.headers.get('x-goog-request-id')) ?? safeGeminiId(response.headers.get('x-request-id'))
      ?? safeGeminiId(data?.responseId)
    : safeRequestId(response.headers.get('request-id')) ?? safeRequestId(data?.request_id);
  observation.provider = {
    name: provider, model: requestedModel, httpStatus: response.status, requestId,
  };
  if (gemini) {
    const usage = data?.usageMetadata;
    if (usage && typeof usage === 'object') {
      observation.usage = {
        inputTokens: tokenCount(usage.promptTokenCount),
        outputTokens: tokenCount(usage.candidatesTokenCount),
        thoughtTokens: tokenCount(usage.thoughtsTokenCount),
        totalTokens: tokenCount(usage.totalTokenCount),
      };
    }
    return;
  }
  if (!data?.usage || typeof data.usage !== 'object') return;
  const { usage } = data;
  const inputTokens = tokenCount(usage.input_tokens);
  const outputTokens = tokenCount(usage.output_tokens);
  const cacheReadInputTokens = tokenCount(usage.cache_read_input_tokens);
  const cacheCreationInputTokens = tokenCount(usage.cache_creation_input_tokens);
  observation.usage = {
    inputTokens, outputTokens,
    ...(cacheReadInputTokens !== null ? { cacheReadInputTokens } : {}),
    ...(cacheCreationInputTokens !== null ? { cacheCreationInputTokens } : {}),
  };
  const model = data.model ?? requestedModel;
  if (![DEFAULT_MODEL, 'claude-haiku-4-5'].includes(model) || inputTokens === null || outputTokens === null) return;
  const fiveMinuteWrites = tokenCount(usage.cache_creation?.ephemeral_5m_input_tokens) ?? 0;
  const oneHourWrites = tokenCount(usage.cache_creation?.ephemeral_1h_input_tokens) ?? 0;
  if (fiveMinuteWrites + oneHourWrites !== (cacheCreationInputTokens ?? 0)) return;
  const microDollars = inputTokens + 5 * outputTokens + 0.1 * (cacheReadInputTokens ?? 0)
    + 1.25 * fiveMinuteWrites + 2 * oneHourWrites;
  observation.estimatedCostUsd = Number((microDollars / 1_000_000).toFixed(8));
}

module.exports = { DEFAULT_MODEL, ReviewFailure, dependencyFailure, networkFailure, providerFailure, recordProviderResponse };

function sub2apiModelSettings(...configuredModels) {
  const model = configuredModels.map(value => String(value ?? '').trim()).find(Boolean) || 'gpt-6.1-terra';
  return { model, ...(model === 'gpt-6.2-sol' ? { reasoningEffort: 'high' } : {}) };
}

module.exports = { sub2apiModelSettings, DEFAULT_REVIEW_VERIFIER_MODEL: 'gpt-6.2-sol' };

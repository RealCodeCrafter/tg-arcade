export type AdResult = { done?: boolean; error?: boolean; description?: string; state?: string };

export const adOutcome = (result: AdResult | undefined) => {
  if (!result) return 'unknown';
  if (result.description && /anti.fraud|suspicious|подозритель|not suitable/i.test(result.description)) return 'not-suitable';
  if (result.error) return 'error';
  if (result.done === true) return 'reward';
  if (result.done === false) return result.state === 'load' ? 'error' : 'skip';
  return 'unknown';
};

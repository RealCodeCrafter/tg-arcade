export type GameActionLog = { kind: string; elapsedMs: number; angle?: number };

export const proofPayload = (sessionId: string, actions: GameActionLog[]) => JSON.stringify([sessionId, actions.map((action) => [action?.kind ?? null, action?.elapsedMs ?? null, action?.angle ?? null])]);

export const fruitKind = (seed: string, index: number) => {
  if (index === 0) return 'apple';
  let value = (parseInt(seed.slice(0, 8), 16) || 0) ^ Math.imul(index + 1, 0x9e3779b9);
  value = Math.imul(value ^ (value >>> 16), 0x7feb352d);
  value = Math.imul(value ^ (value >>> 15), 0x846ca68b);
  value ^= value >>> 16;
  return ['apple', 'orange', 'watermelon'][(value >>> 0) % 3];
};

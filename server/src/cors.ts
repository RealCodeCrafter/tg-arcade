const allowedOrigins = (process.env.CORS_ORIGINS ?? '').split(',').map((origin) => origin.trim()).filter(Boolean);
const frontendOrigins = new Set(['https://tg-arcade-tapc.vercel.app', ...allowedOrigins]);

export function isAllowedOrigin(origin: string | undefined) {
  if (!origin) return true;
  if (frontendOrigins.has(origin)) return true;
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' && url.hostname.endsWith('.vercel.app') && url.hostname.startsWith('tg-arcade-');
  } catch { return false; }
}

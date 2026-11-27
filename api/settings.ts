import { Redis } from '@upstash/redis';

const SETTINGS_KEY = 'canteen:settings';

function getRedis(): Redis {
  const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    throw new Error('Missing KV_REST_API_URL / KV_REST_API_TOKEN');
  }

  return new Redis({ url, token });
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  let redis: Redis | null = null;
  try {
    redis = getRedis();
  } catch (configErr: any) {
    console.error('Settings API: Redis not configured:', configErr?.message);
    if (req.method === 'GET') return res.status(200).json({ settings: null });
    return res.status(503).json({ error: 'Redis not configured. Add KV env vars in Vercel.' });
  }

  try {
    if (req.method === 'GET') {
      const raw = await redis.get(SETTINGS_KEY);
      let settings = null;
      if (raw) {
        settings = typeof raw === 'string' ? JSON.parse(raw) : raw;
      }
      return res.status(200).json({ settings });
    }

    if (req.method === 'POST' || req.method === 'PUT') {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          return res.status(400).json({ error: 'Invalid JSON body' });
        }
      }

      const settings = body.settings || body;
      if (!settings || typeof settings !== 'object') {
        return res.status(400).json({ error: 'Settings payload is required' });
      }

      // If scheduled dispatch time was changed, clear sent locks so the new schedule triggers cleanly
      try {
        const rawExisting = await redis.get(SETTINGS_KEY);
        const existing = rawExisting ? (typeof rawExisting === 'string' ? JSON.parse(rawExisting) : rawExisting) : null;
        const oldTime = existing?.daily_digest?.scheduled_time;
        const newTime = settings?.daily_digest?.scheduled_time;
        if (newTime && newTime !== oldTime) {
          const sentKeys = await redis.keys('canteen:digest:sent:*');
          for (const k of sentKeys || []) {
            await redis.del(k);
          }
          console.log(`[settings] Cleared ${sentKeys?.length || 0} digest sent locks due to schedule change (${oldTime} -> ${newTime})`);
        }
      } catch (clearErr) {
        console.warn('[settings] Failed to clear digest locks:', clearErr);
      }

      await redis.set(SETTINGS_KEY, JSON.stringify(settings));
      return res.status(200).json({ ok: true, settings });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('Settings API error:', error);
    return res.status(500).json({
      error: 'Failed to process settings request',
      details: error?.message || String(error),
    });
  }
}

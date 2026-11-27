export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  const kvUrl = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '';
  const kvToken = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '';
  const smtpHost = process.env.SMTP_HOST || '';
  const smtpUser = process.env.SMTP_USER || '';

  // Test Redis connection
  let redisStatus = 'NOT_CONFIGURED';
  if (kvUrl && kvToken) {
    try {
      const { Redis } = await import('@upstash/redis');
      const redis = new Redis({ url: kvUrl, token: kvToken });
      await redis.ping();
      redisStatus = 'CONNECTED';
    } catch (e: any) {
      redisStatus = `ERROR: ${e?.message}`;
    }
  }

  return res.status(200).json({
    env: {
      KV_REST_API_URL: kvUrl ? `${kvUrl.substring(0, 30)}...` : 'MISSING',
      KV_REST_API_TOKEN: kvToken ? `${kvToken.substring(0, 10)}...` : 'MISSING',
      SMTP_HOST: smtpHost || 'MISSING',
      SMTP_USER: smtpUser || 'MISSING',
    },
    redis: redisStatus,
    node_env: process.env.NODE_ENV || 'unknown',
  });
}

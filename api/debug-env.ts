import { createClient } from '@supabase/supabase-js';

function getSupabase() {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');

  const supaUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const supaKey =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  const smtpHost = process.env.SMTP_HOST || '';
  const smtpUser = process.env.SMTP_USER || '';

  let supabaseStatus = 'NOT_CONFIGURED';
  if (supaUrl && supaKey) {
    try {
      const supabase = getSupabase();
      const { error } = await supabase.from('plants').select('id').limit(1);
      supabaseStatus = error ? `ERROR: ${error.message}` : 'CONNECTED';
    } catch (e: any) {
      supabaseStatus = `ERROR: ${e?.message}`;
    }
  }

  return res.status(200).json({
    env: {
      SUPABASE_URL: supaUrl ? `${supaUrl.substring(0, 35)}...` : 'MISSING',
      SUPABASE_KEY: supaKey ? `${supaKey.substring(0, 12)}...` : 'MISSING',
      SMTP_HOST: smtpHost || 'MISSING',
      SMTP_USER: smtpUser || 'MISSING',
    },
    supabase: supabaseStatus,
    node_env: process.env.NODE_ENV || 'unknown',
  });
}

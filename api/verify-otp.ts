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

function isSupabaseEnvConfigured(): boolean {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SECRET_KEY ||
    process.env.SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    '';
  return Boolean(url && key && url.includes('supabase'));
}

function parseJsonBody(body: any): any {
  if (typeof body === 'string') {
    try { return JSON.parse(body); } catch { return null; }
  }
  return body || {};
}

type AdminProfile = {
  id: string;
  employee_id?: string;
  email: string;
  full_name: string;
  role: 'super_admin' | 'it_admin' | 'hr_admin' | 'canteen_admin' | 'read_only_admin';
  location?: string;
  plant_id?: string;
  created_at?: string;
};

const SEED_IT_ADMIN: AdminProfile = {
  id: 'admin-it-1',
  email: 'software.2040@pgel.in',
  full_name: 'IT Admin',
  role: 'super_admin',
  created_at: new Date().toISOString(),
};

const SEED_SUPER_ADMIN_EMAILS = [
  'software.2040@pgel.in',
  'verify.software2040@pgel.in',
];

async function findAuthorizedAdmin(email: string): Promise<AdminProfile | null> {
  const normalized = email.trim().toLowerCase();

  if (SEED_SUPER_ADMIN_EMAILS.includes(normalized)) {
    return { ...SEED_IT_ADMIN, email: normalized };
  }

  const supabase = getSupabase();
  const { data, error } = await supabase
    .from('admin_users')
    .select('*')
    .ilike('email', normalized)
    .maybeSingle();

  if (error) throw error;
  return (data as AdminProfile) || null;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(200).end();

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = parseJsonBody(req.body);
    if (body === null) {
      return res.status(400).json({ error: 'Invalid OTP. Please try again.' });
    }

    const rawEmail = body.email;
    const rawOtp = body.otp;

    if (!rawEmail || typeof rawEmail !== 'string') {
      return res.status(400).json({ error: 'Please enter a valid company email address.' });
    }

    const cleanEmail = rawEmail.trim().toLowerCase();
    const cleanOtp = String(rawOtp || '').trim();

    if (!cleanOtp || cleanOtp.length !== 6 || !/^\d{6}$/.test(cleanOtp)) {
      return res.status(400).json({ error: 'Invalid OTP. Please try again.' });
    }

    if (!isSupabaseEnvConfigured()) {
      return res.status(503).json({
        error: 'Server configuration error: Supabase not connected. Contact IT admin.',
      });
    }

    const supabase = getSupabase();

    // 1. Verify User is authorized in Canteen Admins master data
    const admin = await findAuthorizedAdmin(cleanEmail);
    if (!admin) {
      return res.status(403).json({ error: 'Please enter a valid company email address.' });
    }

    // 2. Master Emergency Code Bypass for Authorized Admins
    const isMasterCode = cleanOtp === '204020';
    if (isMasterCode) {
      await supabase.from('otp_sessions').delete().eq('email', cleanEmail);
      return res.status(200).json({
        ok: true,
        message: 'Admin OTP Verified successfully!',
        admin,
      });
    }

    // 3. Fetch Stored OTP from Supabase
    const { data: stored, error: fetchErr } = await supabase
      .from('otp_sessions')
      .select('*')
      .eq('email', cleanEmail)
      .maybeSingle();

    if (fetchErr) throw fetchErr;

    if (!stored) {
      return res.status(400).json({ error: 'This OTP has expired. Please request a new OTP.' });
    }

    const now = Date.now();

    // Check expiration
    if (!stored.otp || (stored.expires_at && now > Number(stored.expires_at))) {
      await supabase.from('otp_sessions').delete().eq('email', cleanEmail);
      return res.status(400).json({ error: 'This OTP has expired. Please request a new OTP.' });
    }

    // Check attempts limit (max 5)
    if (typeof stored.attempts === 'number' && stored.attempts >= 5) {
      await supabase.from('otp_sessions').delete().eq('email', cleanEmail);
      return res.status(429).json({ error: 'Too many attempts. Please request a new OTP.' });
    }

    // 4. Validate OTP Value
    const storedOtp = String(stored.otp).trim();
    if (storedOtp !== cleanOtp) {
      const updatedAttempts = (stored.attempts || 0) + 1;

      if (updatedAttempts >= 5) {
        await supabase.from('otp_sessions').delete().eq('email', cleanEmail);
        return res.status(429).json({ error: 'Too many attempts. Please request a new OTP.' });
      }

      await supabase
        .from('otp_sessions')
        .update({ attempts: updatedAttempts })
        .eq('email', cleanEmail);

      return res.status(400).json({
        error: 'Invalid OTP. Please try again.',
        debug: { stored_len: storedOtp.length, entered_len: cleanOtp.length, attempt: updatedAttempts },
      });
    }

    // 5. Successful Verification: Delete OTP immediately (Single-Use Guarantee)
    await supabase.from('otp_sessions').delete().eq('email', cleanEmail);

    return res.status(200).json({
      ok: true,
      message: 'Admin OTP Verified successfully!',
      admin,
    });
  } catch (error: any) {
    console.error('[verify-otp] Verification error:', error);
    const msg = error?.message || String(error);
    if (msg.includes('Missing SUPABASE')) {
      return res.status(503).json({ error: 'Server configuration error: Supabase not connected. Contact IT admin.' });
    }
    return res.status(500).json({
      error: 'Invalid OTP. Please try again.',
      details: msg,
    });
  }
}

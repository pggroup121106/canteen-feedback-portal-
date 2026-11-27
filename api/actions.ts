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

type ActionStatus = 'Pending' | 'In Progress' | 'Action Taken' | 'Closed';

type ActionAuditLog = {
  updated_by: string;
  updated_at: string;
  previous_status?: ActionStatus;
  new_status?: ActionStatus;
  note?: string;
};

type ActionTakenEntry = {
  id: string;
  issue_title: string;
  plant_id: string;
  plant_name?: string;
  feedback_ids: string[];
  complaint_count: number;
  action_description: string;
  responsible_person: string;
  responsible_dept: string;
  action_date: string;
  status: ActionStatus;
  created_at: string;
  updated_at: string;
  created_by: string;
  audit_trail: ActionAuditLog[];
};

async function syncFeedbacksWithAction(
  feedbackIds: string[],
  actionData: {
    status: ActionStatus;
    action_description: string;
    responsible_person: string;
    action_date: string;
  }
) {
  try {
    if (!feedbackIds || feedbackIds.length === 0) return;
    const supabase = getSupabase();
    const isResolved = actionData.status === 'Closed' || actionData.status === 'Action Taken';

    await supabase
      .from('feedback_entries')
      .update({
        action_status: isResolved ? 'resolved' : 'pending',
        action_taken: actionData.action_description,
        action_by: actionData.responsible_person,
        action_at: actionData.action_date,
      })
      .in('id', feedbackIds);
  } catch (syncErr) {
    console.warn('[actions] syncFeedbacksWithAction error:', syncErr);
  }
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (!isSupabaseEnvConfigured()) {
    if (req.method === 'GET') return res.status(200).json({ ok: true, actions: [], count: 0 });
    return res.status(503).json({ error: 'Supabase not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in Vercel.' });
  }

  try {
    const supabase = getSupabase();

    if (req.method === 'GET') {
      const plantId = req.query?.plant_id ? String(req.query.plant_id).trim() : '';
      let query = supabase.from('actions').select('*').order('created_at', { ascending: false });
      if (plantId && plantId !== 'all') {
        query = query.eq('plant_id', plantId);
      }
      const { data, error } = await query;
      if (error) throw error;

      const actions = (data || []) as ActionTakenEntry[];
      return res.status(200).json({ ok: true, actions, count: actions.length });
    }

    if (req.method === 'POST') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      const {
        issue_title,
        plant_id,
        plant_name,
        feedback_ids = [],
        action_description,
        responsible_person = 'Canteen Operations',
        responsible_dept = 'HR & Admin',
        action_date = new Date().toISOString().split('T')[0],
        status = 'Action Taken',
        created_by = 'Admin',
        note,
      } = body;

      if (!issue_title || !action_description) {
        return res.status(400).json({ error: 'Issue title and action description are required' });
      }

      const id = `act-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const now = new Date().toISOString();

      const newAction: ActionTakenEntry = {
        id,
        issue_title: String(issue_title).trim(),
        plant_id: String(plant_id || '').trim(),
        plant_name: plant_name ? String(plant_name).trim() : undefined,
        feedback_ids: Array.isArray(feedback_ids) ? feedback_ids.map(String) : [],
        complaint_count: Array.isArray(feedback_ids) ? feedback_ids.length : 1,
        action_description: String(action_description).trim(),
        responsible_person: String(responsible_person).trim(),
        responsible_dept: String(responsible_dept).trim(),
        action_date: String(action_date),
        status: status as ActionStatus,
        created_at: now,
        updated_at: now,
        created_by: String(created_by).trim(),
        audit_trail: [
          {
            updated_by: String(created_by).trim(),
            updated_at: now,
            new_status: status as ActionStatus,
            note: note ? String(note).trim() : 'Action initiated and recorded',
          },
        ],
      };

      const { error } = await supabase.from('actions').insert(newAction);
      if (error) throw error;

      if (newAction.feedback_ids.length > 0) {
        await syncFeedbacksWithAction(newAction.feedback_ids, {
          status: newAction.status,
          action_description: newAction.action_description,
          responsible_person: newAction.responsible_person,
          action_date: newAction.action_date,
        });
      }

      return res.status(201).json({ ok: true, action: newAction });
    }

    if (req.method === 'PUT') {
      const body = parseJsonBody(req.body);
      if (body === null) {
        return res.status(400).json({ error: 'Invalid JSON body' });
      }

      const { id, updates, updated_by = 'Admin', note } = body;
      if (!id || !updates || typeof updates !== 'object') {
        return res.status(400).json({ error: 'Action id and updates object required' });
      }

      const { data: existing, error: fetchErr } = await supabase
        .from('actions')
        .select('*')
        .eq('id', id)
        .maybeSingle();

      if (fetchErr) throw fetchErr;
      if (!existing) {
        return res.status(404).json({ error: 'Action entry not found' });
      }

      const now = new Date().toISOString();
      const prevStatus = existing.status as ActionStatus;
      const nextStatus = (updates.status || prevStatus) as ActionStatus;

      const auditEntry: ActionAuditLog = {
        updated_by: String(updated_by).trim(),
        updated_at: now,
        previous_status: prevStatus,
        new_status: nextStatus,
        note: note ? String(note).trim() : `Updated: ${Object.keys(updates).join(', ')}`,
      };

      const updatedPayload = {
        ...updates,
        updated_at: now,
        audit_trail: [auditEntry, ...(existing.audit_trail || [])],
      };

      const { data: updatedAction, error: updateErr } = await supabase
        .from('actions')
        .update(updatedPayload)
        .eq('id', id)
        .select()
        .single();

      if (updateErr) throw updateErr;

      if (updatedAction && Array.isArray(updatedAction.feedback_ids)) {
        await syncFeedbacksWithAction(updatedAction.feedback_ids, {
          status: updatedAction.status,
          action_description: updatedAction.action_description,
          responsible_person: updatedAction.responsible_person,
          action_date: updatedAction.action_date,
        });
      }

      return res.status(200).json({ ok: true, action: updatedAction });
    }

    if (req.method === 'DELETE') {
      const body = parseJsonBody(req.body) || {};
      const id = req.query?.id || body.id;
      if (!id) {
        return res.status(400).json({ error: 'Action id is required' });
      }

      const { error } = await supabase.from('actions').delete().eq('id', id);
      if (error) throw error;

      return res.status(200).json({ ok: true, deleted: id });
    }

    return res.status(405).json({ error: 'Method not allowed' });
  } catch (error: any) {
    console.error('[actions] API error:', error);
    return res.status(500).json({
      error: 'Failed to process action request',
      details: error?.message || String(error),
    });
  }
}

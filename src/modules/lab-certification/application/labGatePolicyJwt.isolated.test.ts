/**
 * JWT real contra API Next + stack aislado.
 * Requiere: dev server en LAB_GATE_E2E_BASE_URL (p. ej. http://localhost:3000)
 * con NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54331 (misma instancia que ISOLATED_*).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createClient } from '@supabase/supabase-js';
import { assertIsolatedSupabaseMutationAllowed } from '@/shared/testing/isolatedSupabaseGuard';

const BASE =
  process.env.LAB_GATE_E2E_BASE_URL?.trim() ||
  process.env.LOCAL_BASE_URL?.trim() ||
  '';

describe('lab-gate-policy JWT aislado (sin dev server)', () => {
  it('omite si no hay LAB_GATE_E2E_BASE_URL', () => {
    if (BASE) return;
    expect(BASE).toBe('');
  });
});

const describeJwt = BASE ? describe : describe.skip;

describeJwt('lab-gate-policy JWT aislado', () => {
  const { url, serviceRoleKey } = assertIsolatedSupabaseMutationAllowed('lab_gate_policy jwt');
  const anon =
    process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
    '';
  const admin = createClient(url, serviceRoleKey, { auth: { persistSession: false } });
  const email = `lab-gate-jwt-${Date.now()}@isolated.test`;
  const password = 'LabGate-JWT-2026!';
  let accessToken: string;
  let viewerToken: string;
  let supervisorToken: string;

  beforeAll(async () => {
    const { data: adminUser, error: e1 } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (e1 || !adminUser.user) throw e1 ?? new Error('admin user');

    const { error: roleErr } = await admin.from('user_roles').upsert({
      user_id: adminUser.user.id,
      role: 'admin',
    });
    if (roleErr) throw roleErr;

    const authClient = createClient(url, anon, { auth: { persistSession: false } });
    const { data: session, error: signErr } = await authClient.auth.signInWithPassword({
      email,
      password,
    });
    if (signErr || !session.session) throw signErr ?? new Error('signIn');
    accessToken = session.session.access_token;

    const viewerEmail = `lab-gate-viewer-${Date.now()}@isolated.test`;
    const { data: viewer } = await admin.auth.admin.createUser({
      email: viewerEmail,
      password,
      email_confirm: true,
    });
    const vAuth = createClient(url, anon, { auth: { persistSession: false } });
    const { data: vSession } = await vAuth.auth.signInWithPassword({
      email: viewerEmail,
      password: 'LabGate-JWT-2026!',
    });
    viewerToken = vSession.session?.access_token ?? '';

    const supEmail = `lab-gate-sup-${Date.now()}@isolated.test`;
    const { data: supUser } = await admin.auth.admin.createUser({
      email: supEmail,
      password,
      email_confirm: true,
    });
  if (supUser?.user) {
    await admin.from('user_roles').upsert({ user_id: supUser.user.id, role: 'supervisor' });
    const sAuth = createClient(url, anon, { auth: { persistSession: false } });
    const { data: sSession } = await sAuth.auth.signInWithPassword({ email: supEmail, password });
    supervisorToken = sSession.session?.access_token ?? '';
  }
  });

  it('GET sin auth → 401', async () => {
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`);
    expect(res.status).toBe(401);
  });

  it('GET sin rol → 403', async () => {
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(res.status).toBe(403);
  });

  it('GET admin → 200 y transactional false', async () => {
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { policy: { transactional_gate_authorized: boolean } };
    expect(body.policy.transactional_gate_authorized).toBe(false);
  });

  it('GET supervisor consulta → 200; PUT → 403', async () => {
    const getRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    expect(getRes.status).toBe(200);
    const putRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${supervisorToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(putRes.status).toBe(403);
  });

  it('GET audit supervisor → 200; viewer → 403', async () => {
    const supRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy/audit`, {
      headers: { Authorization: `Bearer ${supervisorToken}` },
    });
    expect(supRes.status).toBe(200);
    const viewRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy/audit`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    expect(viewRes.status).toBe(403);
  });

  it('PUT manipula transactional_gate_authorized → sigue false', async () => {
    const getRes = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const { policy } = (await getRes.json()) as { policy: Record<string, unknown> };
    const res = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...policy,
        transactional_gate_authorized: true,
        change_reason: 'jwt manipulation test',
        technologies: (policy.technologies as { technology_id: string; enabled: boolean }[]).map(
          (t) => ({ technology_id: t.technology_id, enabled: t.enabled }),
        ),
        operations: (policy.operations as { operation_code: string; block_when_mandatory: boolean }[]).map(
          (o) => ({ operation_code: o.operation_code, block_when_mandatory: o.block_when_mandatory }),
        ),
      }),
    });
    expect(res.status).toBe(200);
    const after = await fetch(`${BASE}/api/v1/admin/lab-gate-policy`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const body = (await after.json()) as { policy: { transactional_gate_authorized: boolean } };
    expect(body.policy.transactional_gate_authorized).toBe(false);
  });
});
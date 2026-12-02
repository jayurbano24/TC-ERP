/**
 * QA PX — dos pestañas Chromium con hook montado (flujo incremental real).
 * Escaneos solo vía formulario «Registrar Equipo». BOX_LOCKED en escenario aparte.
 */
import { chromium, type BrowserContext, type Page } from 'playwright';
import type { Session } from '@supabase/supabase-js';
import { stringToBase64URL } from '@supabase/ssr/dist/module/utils/base64url.js';
import { Client } from 'pg';
import { createClient } from '@supabase/supabase-js';
import { writeFileSync } from 'node:fs';
import { ensureMinimalCatalog, QA_BRAND_ID, QA_MODEL_ID } from './incident-qa-catalog.ts';

function qaBaseUrl(): string {
  const raw = process.env.LAB_GATE_E2E_BASE_URL?.trim() || 'http://localhost:3001';
  return raw.replace('127.0.0.1', 'localhost');
}
const BASE = qaBaseUrl();
const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const EVIDENCE = '.tmp-incident-px-playwright-evidence.json';

type PrediagHit = { tab: string; url: string; status: number; at: number };
type ScanHit = { tab: string; status: number; url: string; at: number };

function trackPrediag(page: Page, tab: string, hits: PrediagHit[]) {
  page.on('response', (res) => {
    const url = res.url();
    if (!url.includes('/api/v1/recepcion/px/prediagnostico')) return;
    hits.push({ tab, url, status: res.status(), at: Date.now() });
  });
}

function trackScan(page: Page, tab: string, hits: ScanHit[]) {
  page.on('response', (res) => {
    const url = res.url();
    if (res.request().method() !== 'POST' || !url.includes('/scan')) return;
    hits.push({ tab, url, status: res.status(), at: Date.now() });
  });
}

function supabaseCookieNames(supabaseUrl: string): string[] {
  const host = new URL(supabaseUrl).hostname.replace(/\./g, '-');
  return [`sb-${host}-auth-token`, 'sb-localhost-auth-token', 'sb-127-auth-token'];
}

function cookieDomainForBase(baseUrl: string): string {
  const host = new URL(baseUrl).hostname;
  return host === '127.0.0.1' ? '127.0.0.1' : host;
}

async function injectSupabaseSession(context: BrowserContext, session: Session) {
  const payload = JSON.stringify({
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at,
    expires_in: session.expires_in,
    token_type: session.token_type,
    user: session.user,
  });
  const encoded = `base64-${stringToBase64URL(payload)}`;
  const cookieDomain = cookieDomainForBase(BASE);
  await context.addCookies(
    supabaseCookieNames(apiUrl).map((name) => ({
      name,
      value: encoded,
      domain: cookieDomain,
      path: '/',
      httpOnly: false,
      secure: false,
      sameSite: 'Lax' as const,
    })),
  );
}

async function loginPxUser(tag: string) {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-px-${tag}-${Date.now()}@isolated.test`;
  const password = 'Qa-Px-Pw-9!';
  const { data: u, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !u.user) throw error ?? new Error('createUser');
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await pg.query(`INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`, [
    u.user.id,
    `QA PX ${tag}`,
    email,
  ]);
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_px'::public.app_role) ON CONFLICT DO NOTHING`,
    [u.user.id],
  );
  await pg.end();
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session?.access_token) throw si ?? new Error('signIn');
  return {
    email,
    userId: u.user.id,
    accessToken: s.session.access_token,
    session: s.session,
  } as const;
}

async function apiWithToken<T>(token: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: T }> {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => null)) as T;
  return { status: res.status, json };
}

async function setupPxReception(token: string, operatorName: string, operatorId: string) {
  const stamp = Date.now();
  const guideData = {
    inventoryDestination: 'CENTRAL' as const,
    sap: `SAP-QA-${stamp}`,
    docReferencia: `REF-${stamp}`,
    agencia: 'QA',
    proveedorPx: 'QA Provider',
    guia: '',
    piloto: 'QA Piloto',
    courier: 'QA Courier',
    totalCajasEsperadas: 5,
  };

  const start = await apiWithToken<{
    success: boolean;
    receptionId: string;
    guideNumber: string;
    error?: string;
  }>(token, 'POST', '/api/recepcion/px', {
    guideData,
    operatorName,
    operatorId,
    preferredGuideNumber: `QA-PW-${stamp}`,
  });
  if (!start.json.success || !start.json.receptionId) {
    throw new Error(`start reception failed: ${start.status} ${JSON.stringify(start.json)}`);
  }

  const boxCode = `CAJA-${stamp.toString().slice(-4)}`;
  const boxB = `CAJA-B-${stamp.toString().slice(-4)}`;
  const createA = await apiWithToken<{ success: boolean; box?: { id: string; box_code: string } }>(
    token,
    'POST',
    `/api/recepcion/px/${start.json.receptionId}/boxes`,
    {
      boxCode,
      lots: [{ technologyName: 'QA-Tech', brandId: QA_BRAND_ID, modelId: QA_MODEL_ID, expectedUnits: 8 }],
    },
  );
  if (!createA.json.success || !createA.json.box?.id) {
    throw new Error(`create box A: ${createA.status} ${JSON.stringify(createA.json)}`);
  }

  const createB = await apiWithToken<{ success: boolean; box?: { id: string } }>(
    token,
    'POST',
    `/api/recepcion/px/${start.json.receptionId}/boxes`,
    { boxCode: boxB, lots: [{ technologyName: 'QA-Tech', brandId: QA_BRAND_ID, modelId: QA_MODEL_ID, expectedUnits: 4 }] },
  );
  if (!createB.json.success || !createB.json.box?.id) {
    throw new Error(`create box B: ${createB.status} ${JSON.stringify(createB.json)}`);
  }

  const snap = await apiWithToken<{
    success?: boolean;
    data?: { boxes?: Array<{ box_code: string; id: string }> };
  }>(token, 'GET', `/api/recepcion/px/${start.json.receptionId}`);
  const serverBoxA = createA.json.box!.box_code ?? boxCode;
  const serverBoxB = createB.json.box!.box_code ?? boxB;
  const snapCodes = snap.json?.data?.boxes?.map((b) => b.box_code) ?? [];
  if (!snapCodes.includes(serverBoxA) || !snapCodes.includes(serverBoxB)) {
    throw new Error(`Snapshot sin ambas cajas: ${snapCodes.join(', ')} (esperadas ${serverBoxA}, ${serverBoxB})`);
  }

  return {
    receptionId: start.json.receptionId,
    guideNumber: start.json.guideNumber,
    boxCode: serverBoxA,
    boxB: serverBoxB,
    boxAId: createA.json.box.id,
    boxBId: createB.json.box!.id,
  };
}

async function waitPxCatalogHydrated(page: Page) {
  await page
    .waitForResponse((r) => r.url().includes('/rest/v1/models') && r.request().method() === 'GET' && r.status() === 200, {
      timeout: 120_000,
    })
    .catch(() => undefined);
}

async function waitPxScanFormReady(page: Page) {
  const registrar = page.getByRole('button', { name: /Registrar Equipo/i });
  await registrar.waitFor({ state: 'visible', timeout: 90_000 });
  await page.waitForFunction(
    () => {
      const btn = Array.from(document.querySelectorAll('button')).find((b) =>
        /Registrar Equipo/i.test(b.textContent ?? ''),
      ) as HTMLButtonElement | undefined;
      const second = document.getElementById('scan-input-1');
      const first = document.getElementById('scan-input-0');
      return Boolean(btn && first && second && !btn.disabled);
    },
    null,
    { timeout: 120_000 },
  );
}

async function resumeAndEnterBox(page: Page, guideNumber: string, boxCode: string, receptionId: string) {
  const listResponse = page.waitForResponse(
    (r) => r.url().includes('/api/recepcion/px') && r.request().method() === 'GET',
    { timeout: 90_000 },
  );
  const catalogWait = waitPxCatalogHydrated(page);
  await page.goto(`${BASE}/recepcion`, { waitUntil: 'domcontentloaded', timeout: 120_000 });
  await catalogWait;
  const listRes = await listResponse;
  if (listRes.status() !== 200) {
    throw new Error(`GET /api/recepcion/px → HTTP ${listRes.status()}`);
  }
  const pxBtn = page.getByRole('button', { name: 'PX', exact: true });
  await pxBtn.waitFor({ state: 'visible', timeout: 60_000 });
  await pxBtn.click();
  const guide = page.getByText(guideNumber, { exact: true });
  await guide.waitFor({ state: 'visible', timeout: 90_000 });
  await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes(`/api/recepcion/px/${receptionId}`) && r.request().method() === 'GET',
      { timeout: 90_000 },
    ),
    guide.locator('xpath=ancestor::div[contains(@class,"rounded-xl")]').getByRole('button', { name: 'Continuar' }).click(),
  ]);
  await page.waitForFunction(
    () => Boolean(sessionStorage.getItem('tc_erp_px_incremental_reception_id')),
    null,
    { timeout: 60_000 },
  );
  await page
    .waitForResponse(
      (r) =>
        r.url().includes(`/api/recepcion/px/${receptionId}`) &&
        r.request().method() === 'GET' &&
        r.status() === 200,
      { timeout: 120_000 },
    )
    .catch(() => undefined);
  await page.waitForFunction(
    (code) =>
      Array.from(document.querySelectorAll('h4')).some((h) => h.textContent?.trim() === code),
    boxCode,
    { timeout: 120_000 },
  );
  const boxCard = page
    .getByText(boxCode, { exact: true })
    .first()
    .locator('xpath=ancestor::div[contains(@class,"rounded")]')
    .first();
  await boxCard.scrollIntoViewIfNeeded();
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/lock') && r.request().method() === 'POST', { timeout: 60_000 }).catch(() => undefined),
    boxCard.getByRole('button', { name: /Iniciar captura|Continuar armado|Revisar y cerrar/i }).first().click(),
  ]);
  await waitPxScanFormReady(page);
}

function mkSerialPair(i: number, runSalt: number): { s1: string; s2: string } {
  const pad = `${runSalt}${String(i).padStart(4, '0')}`.slice(-10);
  return { s1: `QA${pad}`, s2: `PX${pad}` };
}

async function fillScanForm(page: Page, pair: { s1: string; s2: string }) {
  const s1 = page.locator('#scan-input-0').or(page.locator('[id^="scan-input-"]').first());
  const s2 = page.locator('#scan-input-1');
  const submit = page.getByRole('button', { name: /Registrar Equipo/i });
  if (!(await submit.isEnabled())) {
    throw new Error('Registrar Equipo deshabilitado (lock / caja llena)');
  }
  await s1.click();
  await s1.pressSequentially(pair.s1, { delay: 10 });
  if (await s2.isVisible().catch(() => false)) {
    await s1.press('Enter');
    await s2.click();
    await s2.pressSequentially(pair.s2, { delay: 10 });
  }
  return submit;
}

/** Escaneo exclusivamente desde el formulario UI (POST /scan). */
async function scanInUi(page: Page, boxCode: string, pair: { s1: string; s2: string }): Promise<{ status: number; url: string }> {
  void boxCode;
  await waitPxScanFormReady(page);
  const scanWait = page.waitForResponse(
    (r) => r.url().includes('/api/recepcion/px/boxes/') && r.url().includes('/scan') && r.request().method() === 'POST',
    { timeout: 90_000 },
  );
  const submit = await fillScanForm(page, pair);
  await Promise.all([scanWait, submit.click()]);
  const res = await scanWait;
  await page.waitForTimeout(500);
  return { status: res.status(), url: res.url() };
}

/** Dispara submit sin esperar POST (cambio de caja con respuesta tardía). */
function fireScanInUi(page: Page, pair: { s1: string; s2: string }): Promise<{ status: number; url: string }> {
  const scanWait = page.waitForResponse(
    (r) => r.url().includes('/api/recepcion/px/boxes/') && r.url().includes('/scan') && r.request().method() === 'POST',
    { timeout: 120_000 },
  );
  return fillScanForm(page, pair)
    .then((submit) => submit.click())
    .then(() => scanWait)
    .then((res) => ({ status: res.status(), url: res.url() }))
    .catch((e) => ({ status: 0, url: String(e) }));
}

async function verifyBoxLockedScenario(
  seeded: { boxAId: string; receptionId: string },
  ownerSession: Session,
  ownerId: string,
) {
  const intruder = await loginPxUser('intruder');
  const ctx = await chromium.launch({ headless: true }).then((b) => b.newContext());
  await injectSupabaseSession(ctx, intruder.session);
  const page = await ctx.newPage();
  const tokenOwner = ownerSession.access_token;
  const scanRes = await apiWithToken<Record<string, unknown>>(
    intruder.accessToken,
    'POST',
    `/api/recepcion/px/boxes/${seeded.boxAId}/scan`,
    {
      receptionId: seeded.receptionId,
      mainSerial: 'QA9999999999',
      serialS2: 'PX9999999999',
      brandId: QA_BRAND_ID,
      modelId: QA_MODEL_ID,
      operatorId: intruder.userId,
      operatorName: 'Intruder',
    },
  );
  const pass = scanRes.status === 409 && JSON.stringify(scanRes.json).includes('BOX_LOCKED');
  await ctx.close();
  void tokenOwner;
  void ownerId;
  return { pass, status: scanRes.status, body: scanRes.json };
}

async function main() {
  if (!serviceKey || !anonKey) throw new Error('ISOLATED_SUPABASE_* keys required');

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await ensureMinimalCatalog(pg);
  await pg.end();

  const userA = await loginPxUser('main');
  const hits: PrediagHit[] = [];
  const scanHits: ScanHit[] = [];
  const browser = await chromium.launch({ headless: true });

  try {
    const ctxA = await browser.newContext();
    const ctxB = await browser.newContext();
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();
    trackPrediag(pageA, 'tab-A', hits);
    trackPrediag(pageB, 'tab-B', hits);
    trackScan(pageA, 'tab-A', scanHits);
    trackScan(pageB, 'tab-B', scanHits);

    const runSalt = Date.now() % 1_000_000_000;
    const seeded = await setupPxReception(userA.accessToken, 'QA PX PW', userA.userId);
    await injectSupabaseSession(ctxA, userA.session);
    await injectSupabaseSession(ctxB, userA.session);

    await resumeAndEnterBox(pageB, seeded.guideNumber, seeded.boxB, seeded.receptionId);
    await resumeAndEnterBox(pageA, seeded.guideNumber, seeded.boxCode, seeded.receptionId);

    const burstStart = Date.now();
    const formScans: Array<{ tab: string; pair: { s1: string; s2: string }; http: number }> = [];
    for (let i = 1; i <= 3; i++) {
      const pair = mkSerialPair(i, runSalt);
      const r = await scanInUi(pageA, seeded.boxCode, pair);
      formScans.push({ tab: 'tab-A', pair, http: r.status });
      await pageA.waitForTimeout(60);
    }
    for (let i = 4; i <= 6; i++) {
      const pair = mkSerialPair(i, runSalt);
      const r = await scanInUi(pageB, seeded.boxB, pair);
      formScans.push({ tab: 'tab-B', pair, http: r.status });
      await pageB.waitForTimeout(60);
    }
    await pageA.waitForTimeout(800);
    await pageB.waitForTimeout(800);
    await pageB.close();

    const tabAGets = hits.filter((h) => h.tab === 'tab-A' && h.at >= burstStart);
    const tabBGets = hits.filter((h) => h.tab === 'tab-B' && h.at >= burstStart);
    const lastPair = mkSerialPair(6, runSalt);
    const lastHit = [...tabAGets, ...tabBGets].sort((a, b) => a.at - b.at).at(-1);
    const withSource = hits.length === 0 || hits.every((h) => h.url.includes('source=px_box_saved_flags'));
    const all200 = hits.every((h) => h.status === 200);
    const allScansOk = formScans.every((s) => s.http >= 200 && s.http < 300);
    const tabBScanUrlsOk = scanHits
      .filter((s) => s.tab === 'tab-B' && s.at >= burstStart)
      .every((s) => s.url.includes(seeded.boxBId));

    const switchStart = Date.now();
    await pageA.getByRole('button', { name: /Volver a Cajas Activas/i }).click();
    await pageA.waitForTimeout(400);
    await apiWithToken(userA.accessToken, 'DELETE', `/api/recepcion/px/boxes/${seeded.boxBId}/lock`, {
      operatorId: userA.userId,
      reason: 'qa_switch_handoff',
    });
    const boxBCard = pageA
      .getByText(seeded.boxB, { exact: true })
      .first()
      .locator('xpath=ancestor::div[contains(@class,"rounded")]')
      .first();
    const prediagAfterSwitch = pageA.waitForResponse(
      (r) =>
        r.url().includes('/api/v1/recepcion/px/prediagnostico') &&
        r.url().includes('source=px_box_saved_flags') &&
        r.status() === 200,
      { timeout: 60_000 },
    );
    await Promise.all([
      pageA.waitForResponse((r) => r.url().includes('/lock') && r.request().method() === 'POST', { timeout: 60_000 }).catch(() => undefined),
      boxBCard.getByRole('button', { name: /Iniciar captura|Continuar armado/i }).first().click(),
    ]);
    await waitPxScanFormReady(pageA);
    await prediagAfterSwitch;
    await pageA.waitForTimeout(500);

    const switchHits = hits.filter((h) => h.tab === 'tab-A' && h.at >= switchStart);
    const switchLast = switchHits.at(-1);
    const tabBEquipIds = hits
      .filter((h) => h.tab === 'tab-B' && h.at >= burstStart)
      .flatMap((h) => {
        const m = h.url.match(/equipmentIds=([^&]+)/);
        return m ? decodeURIComponent(m[1]).split(',') : [];
      });
    const activeReflectsBoxB =
      tabBEquipIds.length > 0 && switchHits.some((h) => tabBEquipIds.some((id) => h.url.includes(id)));

    await apiWithToken(userA.accessToken, 'POST', `/api/recepcion/px/boxes/${seeded.boxAId}/lock`, {
      operatorId: userA.userId,
      operatorName: 'QA PX A',
    });
    const boxLocked = await verifyBoxLockedScenario(seeded, userA.session, userA.userId);

    const report = {
      pass:
        allScansOk &&
        tabBScanUrlsOk &&
        withSource &&
        all200 &&
        tabAGets.length <= 4 &&
        tabBGets.length <= 4 &&
        hits.length > 0 &&
        scanHits.every((s) => s.status >= 200 && s.status < 300) &&
        activeReflectsBoxB &&
        boxLocked.pass,
      seeded,
      formScans,
      scanHits,
      dualTab: {
        tabA_gets: tabAGets.length,
        tabB_gets: tabBGets.length,
        maxPerTab: 4,
        withSource,
        all200,
        lastHitUrl: lastHit?.url,
        lastSerial: lastPair.s1,
      },
      boxSwitch: { gets: switchHits.length, activeReflectsBoxB, lastUrl: switchLast?.url, tabBScanUrlsOk },
      boxLocked,
      hits,
      switchHits,
    };

    writeFileSync(EVIDENCE, JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));
    await browser.close();
    if (!report.pass) process.exit(1);
  } catch (err) {
    const fail = {
      pass: false,
      firstError: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    };
    writeFileSync(EVIDENCE, JSON.stringify(fail, null, 2));
    console.error(JSON.stringify(fail, null, 2));
    await browser.close();
    process.exit(1);
  }
}

main();
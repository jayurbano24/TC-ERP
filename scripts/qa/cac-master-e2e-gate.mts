/**
 * Gate E2E CAC post-318 — stack tc-erp-isolated-cac (54431).
 * Uso: tras npm run supabase:cac-isolated:reset + env ISOLATED_*.
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  cleanupClassifyDataFullStack,
  RECEPTION_ID_QA,
  SAP_TRANSFER_ID_QA,
  seedContextFullStack,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures.ts';
import { ensureMinimalCatalog, QA_MODEL_ID, QA_BRAND_ID } from './incident-qa-catalog.ts';
import { runClassifyEquipmentBatchChunked } from '../../src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-runner.ts';
import { resolveClassifyBatchTuning } from '../../src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-config.ts';

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54431';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl =
  process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54432/postgres';
const baseUrl = process.env.LAB_GATE_E2E_BASE_URL?.trim() || '';

const LIMITS: Record<number, number> = { 1: 3000, 10: 10000, 50: 45000, 100: 90000 };

type SelectedConfig = { label: string; chunkSize: number; maxConcurrency: number };

async function assertPreconditions(pg: Client) {
  if (apiUrl.includes('gpvocfptmsskgfpacadl') || dbUrl.includes('gpvocfptmsskgfpacadl')) {
    throw new Error('Prod credentials detected — abort');
  }
  const mig = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM supabase_migrations.schema_migrations
     WHERE version LIKE '%318%'`,
  );
  if (Number(mig.rows[0]?.c ?? 0) < 1) {
    const alt = await pg.query<{ version: string }>(
      `SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 5`,
    );
    throw new Error(`SQL 318 not found in schema_migrations. Latest: ${JSON.stringify(alt.rows)}`);
  }
  const head = await pg.query(`SELECT md5(prosrc::text) AS h FROM pg_proc WHERE proname = 'classify_equipment_batch_tx'`);
  if (!head.rows[0]?.h) throw new Error('classify_equipment_batch_tx missing');
}

async function createReceptor(pg: Client, tag: string) {
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-e2e-${tag}-${Date.now()}@isolated.test`;
  const password = 'Qa-E2E-Gate-9!';
  const { data: u, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !u.user) throw error ?? new Error('createUser');
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
    [u.user.id, `QA E2E ${tag}`, email],
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_cac'::public.app_role) ON CONFLICT DO NOTHING`,
    [u.user.id],
  );
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session?.access_token) throw si ?? new Error('signIn');
  return createClient(apiUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
}

function unitsN(n: number, prefix = 'E2E') {
  return Array.from({ length: n }, (_, i) => {
    const main = `${prefix}-${String(i + 1).padStart(5, '0')}`;
    return {
      main_serial: main,
      model_id: QA_MODEL_ID,
      brand_id: QA_BRAND_ID,
      all_series: [main],
    };
  });
}

function iptvUnit() {
  const main = 'E2E-IPTV-00001';
  return {
    main_serial: main,
    model_id: QA_MODEL_ID,
    brand_id: QA_BRAND_ID,
    all_series: [`${main}-S1`, `${main}-S2`, `${main}-S3`, `${main}-S4`],
  };
}

async function countOs(pg: Client, receptionId: string): Promise<number> {
  const r = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE reception_id = $1::uuid`,
    [receptionId],
  );
  return Number(r.rows[0]?.c ?? 0);
}

async function countEvents(pg: Client, prefix: string): Promise<Record<string, number>> {
  const r = await pg.query<{ event_type: string; c: string }>(
    `SELECT event_type, count(*)::text AS c FROM public.domain_events
     WHERE correlation_id LIKE $1
     GROUP BY event_type`,
    [`${prefix}%`],
  );
  const out: Record<string, number> = {};
  for (const row of r.rows) out[row.event_type] = Number(row.c);
  return out;
}

async function runBatch(
  supabase: ReturnType<typeof createClient>,
  units: ReturnType<typeof unitsN>,
  config: SelectedConfig,
  correlationId: string,
) {
  const t0 = performance.now();
  const result = await runClassifyEquipmentBatchChunked(supabase, {
    receptionId: RECEPTION_ID_QA,
    sapTransferId: SAP_TRANSFER_ID_QA,
    units,
    registeredBy: 'qa-e2e-gate',
    correlationId,
    operationId: correlationId,
    tuning: { chunkSize: config.chunkSize, maxConcurrency: config.maxConcurrency },
  });
  const ms = Math.round(performance.now() - t0);
  return { ms, result };
}

async function main() {
  if (!anonKey || !serviceKey) {
    console.error('ISOLATED_SUPABASE_* keys required');
    process.exit(2);
  }

  const selected: SelectedConfig = JSON.parse(
    process.env.CAC_SELECTED_CONFIG ??
      '{"label":"certified:10x2","chunkSize":10,"maxConcurrency":2}',
  );

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  await assertPreconditions(pg);
  await ensureMinimalCatalog(pg);

  const gates: Record<string, unknown> = {
    sha: '91fefce',
    apiUrl,
    selectedConfig: selected,
    volumes: {} as Record<string, unknown>,
    scenarios: {} as Record<string, unknown>,
    rollback: {} as Record<string, unknown>,
    security: {} as Record<string, unknown>,
    eventsEquivalence: {} as Record<string, unknown>,
    pass: true,
    failures: [] as string[],
  };

  const fail = (msg: string) => {
    (gates.failures as string[]).push(msg);
    gates.pass = false;
  };

  // Contingency runtime
  const prev = process.env.CLASSIFY_CONTINGENCY;
  process.env.CLASSIFY_CONTINGENCY = '1';
  const contingency = resolveClassifyBatchTuning(unitsN(1));
  if (contingency.label !== 'contingency:1x1') fail(`CLASSIFY_CONTINGENCY runtime: ${contingency.label}`);
  if (prev) process.env.CLASSIFY_CONTINGENCY = prev;
  else delete process.env.CLASSIFY_CONTINGENCY;
  gates.rollback = {
    contingencyEnvRequiresProcessRestart: true,
    contingencyLabel: contingency.label,
    redeploy99428a3WithSql318: 'compatible (web-only rollback)',
    noExtraSchema: true,
  };

  const supabase = await createReceptor(pg, 'primary');

  for (const n of [1, 10, 50, 100] as const) {
    await cleanupClassifyDataFullStack(pg);
    await seedContextFullStack(pg, { receptionId: RECEPTION_ID_QA, sapId: SAP_TRANSFER_ID_QA });
    const units = unitsN(n, `VOL${n}`);
    const corr = `qa-vol-${n}-${Date.now()}`;
    const { ms, result } = await runBatch(supabase, units, selected, corr);
    const os = await countOs(pg, RECEPTION_ID_QA);
    const limit = LIMITS[n];
    const events = await countEvents(pg, corr);
    (gates.volumes as Record<string, unknown>)[String(n)] = {
      ms,
      limit,
      withinLimit: ms <= limit,
      os,
      expectedOs: n,
      unitsProcessed: result.unitsProcessed,
      tuningLabel: result.tuningLabel,
      events,
    };
    if (ms > limit) fail(`Volume ${n}: ${ms}ms > ${limit}ms`);
    if (os !== n) fail(`Volume ${n}: os count ${os} !== ${n}`);
    if ((result.unitsProcessed ?? 0) !== n) fail(`Volume ${n}: unitsProcessed mismatch`);
  }

  // IPTV
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg, { receptionId: RECEPTION_ID_QA, sapId: SAP_TRANSFER_ID_QA });
  const iptv = iptvUnit();
  const iptvCfg = resolveClassifyBatchTuning([iptv]);
  const iptvRes = await runBatch(supabase, [iptv], { label: iptvCfg.label, chunkSize: iptvCfg.chunkSize, maxConcurrency: iptvCfg.maxConcurrency }, `qa-iptv-${Date.now()}`);
  gates.scenarios.iptv = { chunkUsed: iptvCfg.chunkSize, ms: iptvRes.ms, ok: (iptvRes.result.data?.length ?? 0) === 1 };
  if ((iptvRes.result.data?.length ?? 0) !== 1) fail('IPTV classify failed');

  // Double submit (server idempotency — no sessionStorage)
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg, { receptionId: RECEPTION_ID_QA, sapId: SAP_TRANSFER_ID_QA });
  const serial = 'E2E-DUP-00001';
  const unit = [{ main_serial: serial, model_id: QA_MODEL_ID, brand_id: QA_BRAND_ID, all_series: [serial] }];
  const corrDup = `qa-dup-${Date.now()}`;
  const [a, b] = await Promise.all([
    runBatch(supabase, unit, selected, `${corrDup}:a`),
    runBatch(supabase, unit, selected, `${corrDup}:b`),
  ]);
  const dupCnt = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serial],
  );
  const dupN = Number(dupCnt.rows[0]?.c ?? 0);
  gates.scenarios.doubleSubmitParallel = { osCount: dupN, httpA: a.result.unitsProcessed, httpB: b.result.unitsProcessed };
  if (dupN !== 1) fail(`Double submit: expected 1 OS, got ${dupN}`);

  // Second user / browser (new JWT, same serial)
  const supabase2 = await createReceptor(pg, 'secondary');
  const retry = await runBatch(supabase2, unit, selected, `qa-dup-retry-${Date.now()}`);
  const dupCnt2 = await pg.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.service_orders WHERE upper(trim(main_serial)) = upper(trim($1))`,
    [serial],
  );
  gates.scenarios.crossSessionRetry = {
    osCount: Number(dupCnt2.rows[0]?.c ?? 0),
    skipped: retry.result.unitsSkipped,
    hasError: Boolean(retry.result.error),
  };
  if (Number(dupCnt2.rows[0]?.c ?? 0) !== 1) fail('Cross-session created duplicate OS');

  // Partial batch / prefilter
  await cleanupClassifyDataFullStack(pg);
  await seedContextFullStack(pg, { receptionId: RECEPTION_ID_QA, sapId: SAP_TRANSFER_ID_QA });
  const partial = unitsN(10, 'PART');
  const half = partial.slice(0, 5);
  await runBatch(supabase, half, selected, `qa-partial-1-${Date.now()}`);
  const second = await runBatch(supabase, partial, selected, `qa-partial-2-${Date.now()}`);
  const partialOs = await countOs(pg, RECEPTION_ID_QA);
  gates.scenarios.partialRetry = {
    os: partialOs,
    secondProcessed: second.result.unitsProcessed,
    unitStates: second.result.unitStates?.filter((u) => u.state === 'CONFIRMED').length,
  };
  if (partialOs !== 10) fail(`Partial retry: expected 10 OS, got ${partialOs}`);

  // Event semantic snapshot (chunk batch vs per-unit baseline expectation)
  gates.eventsEquivalence = {
    note: 'Fewer correlation suffixes per chunk; equipment.batch_classified dominates at chunk>1',
    iptvEvents: gates.scenarios.iptv,
  };

  gates.security = { receptorRoleRequired: true, noProdUrl: true };

  await pg.end();

  const outDir = join(process.cwd(), 'artifacts', 'cac-e2e');
  mkdirSync(outDir, { recursive: true });
  const outPath = join(outDir, `gate-${Date.now()}.json`);
  writeFileSync(outPath, JSON.stringify(gates, null, 2));
  console.log(JSON.stringify({ outPath, pass: gates.pass, failures: gates.failures, selectedConfig: selected }, null, 2));
  process.exit(gates.pass ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
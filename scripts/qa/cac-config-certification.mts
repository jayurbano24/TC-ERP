/**
 * Certificación Config C — compara perfiles chunk/conc en stack aislado (sin prod).
 * Uso: ISOLATED_SUPABASE_* + CLASSIFY_FULL_DATABASE_URL + npx tsx scripts/qa/cac-config-certification.mts
 */
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import {
  cleanupClassifyDataFullStack,
  RECEPTION_ID,
  SAP_TRANSFER_ID,
  seedContextFullStack,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures.ts';
import {
  resolveClassifyBatchTuning,
  type ResolvedClassifyBatchTuning,
} from '../../src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-config.ts';
import { chunkClassifyUnits } from '../../src/modules/sap-transfer/infrastructure/rpc/classify-equipment-batch-chunk.ts';
import { ensureMinimalCatalog } from './incident-qa-catalog.ts';

type Profile = ResolvedClassifyBatchTuning;

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54431';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl =
  process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54432/postgres';

if (apiUrl.includes('gpvocfptmsskgfpacadl') || dbUrl.includes('gpvocfptmsskgfpacadl')) {
  console.error('Refusing prod Supabase target');
  process.exit(2);
}

const SCENARIOS = [1, 10, 50, 100] as const;

async function signIn(
  pg: Client,
): Promise<{ client: ReturnType<typeof createClient>; userId: string }> {
  if (!serviceKey) throw new Error('ISOLATED_SUPABASE_SERVICE_ROLE_KEY requerida');
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const email = `qa-config-c-${Date.now()}@isolated.test`;
  const password = 'Qa-ConfigC-9!';
  const { data: u, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !u.user) throw error ?? new Error('createUser');
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING`,
    [u.user.id, 'QA Config C', email],
  );
  await pg.query(
    `INSERT INTO public.user_roles (user_id, role) VALUES ($1,'receptor_cac'::public.app_role) ON CONFLICT DO NOTHING`,
    [u.user.id],
  );
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: s, error: si } = await auth.auth.signInWithPassword({ email, password });
  if (si || !s.session?.access_token) throw si ?? new Error('signIn');
  const client = createClient(apiUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${s.session.access_token}` } },
  });
  return { client, userId: u.user.id };
}

function makeUnits(n: number, catalog: { modelId: string; brandId: string }) {
  return Array.from({ length: n }, (_, i) => ({
    main_serial: `CFG-C-${String(i + 1).padStart(4, '0')}`,
    model_id: catalog.modelId,
    brand_id: catalog.brandId,
    all_series: [`CFG-C-${String(i + 1).padStart(4, '0')}`],
  }));
}

async function runProfile(
  client: ReturnType<typeof createClient>,
  profile: Profile,
  unitCount: number,
  catalog: { modelId: string; brandId: string },
): Promise<{ ms: number; rpcCalls: number }> {
  const units = makeUnits(unitCount, catalog);
  const chunks = chunkClassifyUnits(units, profile.chunkSize);
  const concurrency = Math.min(profile.maxConcurrency, chunks.length);
  const t0 = performance.now();
  let rpcCalls = 0;

  for (let start = 0; start < chunks.length; start += concurrency) {
    const wave = chunks.slice(start, start + concurrency);
    await Promise.all(
      wave.map((chunkUnits, offset) =>
        client.rpc('classify_equipment_batch_tx', {
          p_reception_id: RECEPTION_ID,
          p_sap_transfer_id: SAP_TRANSFER_ID,
          p_units: chunkUnits,
          p_registered_by: 'qa-config-c',
          p_correlation_id: `cfg-c-${unitCount}:u${start + offset + 1}`,
        }).then((res) => {
          rpcCalls += 1;
          if (res.error) throw new Error(res.error.message);
          return res;
        }),
      ),
    );
  }

  return { ms: performance.now() - t0, rpcCalls };
}

async function main() {
  if (!anonKey) {
    console.error('ISOLATED_SUPABASE_ANON_KEY requerida');
    process.exit(2);
  }

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const catalog = await ensureMinimalCatalog(pg);
  const stub = makeUnits(1, catalog);
  const profiles: Profile[] = [
    { profile: 'certified', chunkSize: 1, maxConcurrency: 3, label: 'baseline:1x3' },
    resolveClassifyBatchTuning(stub, { chunkSize: 1, maxConcurrency: 1 }),
    resolveClassifyBatchTuning(stub, { chunkSize: 5, maxConcurrency: 2 }),
    resolveClassifyBatchTuning(stub, { chunkSize: 10, maxConcurrency: 2 }),
  ];

  const { client } = await signIn(pg);

  const report: Record<string, unknown>[] = [];

  for (const unitCount of SCENARIOS) {
    const row: Record<string, unknown> = { units: unitCount };
    for (const profile of profiles) {
      await cleanupClassifyDataFullStack(pg);
      await seedContextFullStack(pg);
      const { ms, rpcCalls } = await runProfile(
        client,
        profile,
        unitCount,
        catalog,
      );
      row[profile.label] = { ms: Math.round(ms), rpcCalls };
    }
    report.push(row);
  }

  await pg.end();

  const pickWinner = (unitCount: number): string => {
    const row = report.find((r) => r.units === unitCount);
    if (!row) return 'certified:10x2';
    const candidates = profiles.map((p) => ({
      label: p.label,
      ms: (row[p.label] as { ms: number }).ms,
    }));
    candidates.sort((a, b) => a.ms - b.ms);
    return candidates[0]?.label ?? 'certified:10x2';
  };

  console.log(JSON.stringify({ report, winners: Object.fromEntries(SCENARIOS.map((n) => [n, pickWinner(n)])) }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
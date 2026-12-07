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

type Profile = ResolvedClassifyBatchTuning;

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const SCENARIOS = [1, 10, 50, 100] as const;

async function signIn(): Promise<{ client: ReturnType<typeof createClient>; userId: string }> {
  const email = `qa-config-c-${Date.now()}@isolated.test`;
  const password = 'Qa-ConfigC-9!';
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data, error } = await auth.auth.signUp({ email, password });
  if (error || !data.session?.access_token || !data.user?.id) {
    throw new Error(`signUp: ${error?.message ?? 'no session'}`);
  }
  const client = createClient(apiUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${data.session.access_token}` } },
  });
  return { client, userId: data.user.id };
}

function makeUnits(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    main_serial: `CFG-C-${String(i + 1).padStart(4, '0')}`,
    model_id: 'model-qa',
    brand_id: 'brand-qa',
    all_series: [`CFG-C-${String(i + 1).padStart(4, '0')}`],
  }));
}

async function runProfile(
  client: ReturnType<typeof createClient>,
  profile: Profile,
  unitCount: number,
): Promise<{ ms: number; rpcCalls: number }> {
  const units = makeUnits(unitCount);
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

  const profiles: Profile[] = [
    resolveClassifyBatchTuning(makeUnits(1), { chunkSize: 10, maxConcurrency: 2 }),
    resolveClassifyBatchTuning(makeUnits(1), { chunkSize: 5, maxConcurrency: 2 }),
    resolveClassifyBatchTuning(makeUnits(1), { chunkSize: 1, maxConcurrency: 1 }),
  ];

  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const { client, userId } = await signIn();
  await pg.query(
    `INSERT INTO public.profiles (id, full_name, email) VALUES ($1, $2, $3)
     ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name`,
    [userId, 'QA Config C', `qa-${userId}@isolated.test`],
  );

  const report: Record<string, unknown>[] = [];

  for (const unitCount of SCENARIOS) {
    const row: Record<string, unknown> = { units: unitCount };
    for (const profile of profiles) {
      await cleanupClassifyDataFullStack(pg);
      await seedContextFullStack(pg);
      const { ms, rpcCalls } = await runProfile(client, profile, unitCount);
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
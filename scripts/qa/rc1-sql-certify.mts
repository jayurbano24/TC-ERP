/**
 * G2 — Certificación SQL RC1 (aislado 54332). Solo lectura + smoke RPC rechazo total.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import {
  auditClassifyRpcState,
  readPublicClassifyFunctionDef,
} from '../../src/modules/recepcion/server/classifyMigrationHarness.ts';
import {
  cleanupClassifyDataFullStack,
  establishClassifyAuthSession,
  RECEPTION_ID,
  SAP_TRANSFER_ID,
  seedContextFullStack,
  snapshot,
} from '../../src/modules/recepcion/server/classifyIntegrationFixtures.ts';

const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL?.trim() || 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

const report: Record<string, unknown> = { dbUrl: dbUrl.replace(/:[^:@]+@/, ':***@') };

async function main() {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();

  const mig311 = readFileSync(
    join(process.cwd(), 'supabase', 'migrations', '311_cac_classify_structured_total_rejection.sql'),
    'utf8',
  );
  report.migration311IndependentOf308 = !mig311.includes('308_') && !mig311.includes('309_') && !mig311.includes('310_');

  const versions = await client.query<{ version: string }>(
    `SELECT version FROM supabase_migrations.schema_migrations ORDER BY version DESC LIMIT 5`,
  );
  report.latestMigrations = versions.rows.map((r) => r.version);
  report.has311Applied = versions.rows.some((r) => r.version === '311' || r.version.includes('311'));

  const audit = await auditClassifyRpcState(client);
  report.classifyRpcAudit = audit;

  const def = await readPublicClassifyFunctionDef(client);
  report.publicRpcHasRejectedAll = def.includes('rejected_all');
  report.publicRpcHasSecurityDefiner = def.includes('SECURITY DEFINER');
  report.publicRpcSearchPath = def.includes('SET search_path = public');

  const owner = await client.query<{ owner: string }>(`
    SELECT pg_get_userbyid(p.proowner) AS owner
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'classify_equipment_batch_tx'
    LIMIT 1
  `);
  report.publicRpcOwner = owner.rows[0]?.owner;

  const emitCac = await client.query<{ exists: boolean }>(`
    SELECT EXISTS (
      SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'classify_equipment_batch_tx_emit_cac_events'
    ) AS exists
  `);
  report.emitCacEventsExists = emitCac.rows[0]?.exists;

  const eventsBefore = await client.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.domain_events WHERE event_type LIKE '%classif%'`,
  );

  await cleanupClassifyDataFullStack(client);
  await seedContextFullStack(client);
  await establishClassifyAuthSession(client);

  const snapBefore = await snapshot(client);
  const reject = await client.query<{ result: Record<string, unknown> }>(
    `SELECT public.classify_equipment_batch_tx($1::uuid, $2::uuid, $3::jsonb, 'rc1-gate', 'rc1-total-reject') AS result`,
    [
      RECEPTION_ID,
      SAP_TRANSFER_ID,
      JSON.stringify([{ main_serial: '', all_series: [''] }]),
    ],
  );
  report.totalRejectPayload = reject.rows[0]?.result;

  const snapAfter = await snapshot(client);
  const eventsAfter = await client.query<{ c: string }>(
    `SELECT count(*)::text AS c FROM public.domain_events WHERE event_type LIKE '%classif%'`,
  );

  report.mutations = {
    osDelta: snapAfter.os.length - snapBefore.os.length,
    seriesDelta: snapAfter.series.length - snapBefore.series.length,
    classifyEventsDelta: Number(eventsAfter.rows[0]?.c) - Number(eventsBefore.rows[0]?.c),
  };

  await client.end();
  console.log(JSON.stringify(report, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
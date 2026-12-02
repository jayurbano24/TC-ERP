/**
 * Smoke PX + CAC prediag gates — solo DB aislada 54332.
 */
import { Client } from 'pg';
import { randomUUID } from 'node:crypto';

const dbUrl = process.env.CLASSIFY_FULL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

type StepResult = { name: string; pass: boolean; detail: string };

async function expectFailure(client: Client, sql: string, params: unknown[]): Promise<{ pass: boolean; msg: string }> {
  try {
    await client.query(sql, params);
    return { pass: false, msg: 'No bloqueó' };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { pass: /PREDIAG_REQUIRED(_CAC)?/i.test(msg), msg };
  }
}

async function main() {
  const client = new Client({ connectionString: dbUrl });
  await client.connect();
  const results: StepResult[] = [];

  const receptionId = randomUUID();
  const boxId = randomUUID();
  const eq1 = randomUUID();
  const eq2 = randomUUID();
  const brandId = '10000000-0000-4000-8000-000000000010';
  const modelId = '10000000-0000-4000-8000-000000000012';

  try {
    await client.query('BEGIN');
    await client.query(
      `INSERT INTO public.receptions (id, guide_number, status, source, version)
       VALUES ($1, $2, 'EN_PROCESO', 'px', 1)`,
      [receptionId, `QA-PREDIAG-${Date.now()}`],
    );
    await client.query(
      `INSERT INTO public.boxes (id, reception_id, box_code, status, rack_location, declared_quantity, capacity)
       VALUES ($1, $2, $3, 'closed', 'PX_CAPTURA', 2, 2)`,
      [boxId, receptionId, `QA-BOX-${Date.now()}`],
    );
    await client.query(
      `INSERT INTO public.px_reception_equipment
         (id, reception_id, box_id, main_serial, capture_status, brand_id, model_id)
       VALUES
         ($1, $3, $4, 'QA-PX-S1', 'active', $5, $6),
         ($2, $3, $4, 'QA-PX-S2', 'active', $5, $6)`,
      [eq1, eq2, receptionId, boxId, brandId, modelId],
    );
    await client.query(
      `INSERT INTO public.px_equipment_prediagnosticos
         (equipment_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
       VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'smoke px eq1')`,
      [eq1],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  }

  const pxBlocked = await expectFailure(
    client,
    `UPDATE public.boxes SET rack_location = 'BODEGA_CENTRAL' WHERE id = $1`,
    [boxId],
  );
  results.push({
    name: 'PX prep BODEGA sin prediag eq2',
    pass: pxBlocked.pass,
    detail: pxBlocked.pass ? 'Trigger PREDIAG_REQUIRED' : pxBlocked.msg,
  });

  const rackBefore = await client.query<{ rack: string }>(
    `SELECT rack_location AS rack FROM public.boxes WHERE id = $1`,
    [boxId],
  );
  results.push({
    name: 'PX caja sin cambio de estado tras bloqueo',
    pass: rackBefore.rows[0]?.rack !== 'BODEGA_CENTRAL',
    detail: `rack=${rackBefore.rows[0]?.rack ?? '?'}`,
  });

  await client.query(
    `INSERT INTO public.px_equipment_prediagnosticos
       (equipment_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'A', '{}'::jsonb, '{}'::jsonb, 'reparado', 'smoke px eq2')`,
    [eq2],
  );

  let pxAllowed = false;
  try {
    await client.query(`UPDATE public.boxes SET rack_location = 'BODEGA_CENTRAL' WHERE id = $1`, [boxId]);
    const { rows } = await client.query<{ rack: string }>(
      `SELECT rack_location AS rack FROM public.boxes WHERE id = $1`,
      [boxId],
    );
    pxAllowed = rows[0]?.rack === 'BODEGA_CENTRAL';
  } catch {
    pxAllowed = false;
  }
  results.push({
    name: 'PX prep BODEGA con ambos prediag',
    pass: pxAllowed,
    detail: pxAllowed ? 'rack_location=BODEGA_CENTRAL' : 'Update falló',
  });

  const cacReceptionId = randomUUID();
  const osId = randomUUID();
  const osIdStale = randomUUID();
  const seriesId = randomUUID();
  const seriesSn = `QA-CAC-${Date.now()}`;
  await client.query(
    `INSERT INTO public.receptions (id, guide_number, status, source, version)
     VALUES ($1, $2, 'CLASIFICADA', 'cac', 1)`,
    [cacReceptionId, `QA-CAC-GATE-${Date.now()}`],
  );
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5)`,
    [osId, cacReceptionId, seriesSn, modelId, brandId],
  );
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5)`,
    [osIdStale, cacReceptionId, `STALE-${Date.now()}`, modelId, brandId],
  );
  await client.query(
    `INSERT INTO public.series (id, serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, $3, 'RECEPCIONADO_BODEGA_GENERAL', $4, $5)`,
    [seriesId, seriesSn, osId, brandId, modelId],
  );

  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', '[BACKFILL] no cuenta como operador')`,
    [osId],
  );
  const cacIncomplete = await expectFailure(
    client,
    `UPDATE public.series SET current_status = 'in_central_warehouse', current_box_id = NULL WHERE id = $1`,
    [seriesId],
  );
  results.push({
    name: 'CAC ingreso Central prediag backfill (no operador)',
    pass: cacIncomplete.pass,
    detail: cacIncomplete.msg.slice(0, 120),
  });

  await client.query(`DELETE FROM public.prediagnosticos WHERE service_order_id = $1`, [osId]);
  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'prediag OS anterior (no aplica)')`,
    [osIdStale],
  );

  const cacBlockedCentral = await expectFailure(
    client,
    `UPDATE public.series SET current_status = 'in_central_warehouse', current_box_id = NULL WHERE id = $1`,
    [seriesId],
  );
  results.push({
    name: 'CAC ingreso Central (desde General) sin prediag OS vigente',
    pass: cacBlockedCentral.pass,
    detail: cacBlockedCentral.pass ? 'Trigger PREDIAG_REQUIRED_CAC' : cacBlockedCentral.msg,
  });

  const seriesIdValidation = randomUUID();
  const seriesSnValidation = `QA-VAL-${Date.now()}`;
  await client.query(
    `INSERT INTO public.series (id, serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, $3, 'in_validation', $4, $5)`,
    [seriesIdValidation, seriesSnValidation, osId, brandId, modelId],
  );
  const cacBlockedValidation = await expectFailure(
    client,
    `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE id = $1`,
    [seriesIdValidation],
  );
  results.push({
    name: 'CAC ingreso Central (desde in_validation) sin prediag',
    pass: cacBlockedValidation.pass,
    detail: cacBlockedValidation.pass ? 'Trigger PREDIAG_REQUIRED_CAC' : cacBlockedValidation.msg,
  });

  await client.query(`DELETE FROM public.prediagnosticos WHERE service_order_id = $1`, [osIdStale]);
  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'B', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'smoke cac operador vigente')`,
    [osId],
  );

  let cacAllowed = false;
  try {
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE id = $1`,
      [seriesId],
    );
    const { rows } = await client.query<{ st: string }>(
      `SELECT current_status::text AS st FROM public.series WHERE id = $1`,
      [seriesId],
    );
    cacAllowed = rows[0]?.st === 'in_central_warehouse';
  } catch {
    cacAllowed = false;
  }
  results.push({
    name: 'CAC ingreso Central con prediag OS vigente',
    pass: cacAllowed,
    detail: cacAllowed ? 'in_central_warehouse' : 'Update falló',
  });

  const readiness = await client.query<{ missing: number }>(
    `SELECT (public.px_reception_prediag_readiness($1)->>'missing_count')::int AS missing`,
    [receptionId],
  );
  results.push({
    name: 'RPC px_reception_prediag_readiness tras completar',
    pass: readiness.rows[0]?.missing === 0,
    detail: `missing_count=${readiness.rows[0]?.missing ?? '?'}`,
  });

  const seriesMixA = `QA-MIX-A-${Date.now()}`;
  const seriesMixB = `QA-MIX-B-${Date.now()}`;
  const osOk = randomUUID();
  const osBad = randomUUID();
  await client.query(
    `INSERT INTO public.service_orders (id, reception_id, main_serial, status, model_id, brand_id)
     VALUES ($1, $2, $3, 'INGRESADO', $4, $5), ($6, $2, $7, 'INGRESADO', $4, $5)`,
    [osOk, cacReceptionId, seriesMixA, modelId, brandId, osBad, seriesMixB],
  );
  await client.query(
    `INSERT INTO public.series (serial_number, service_order_id, current_status, brand_id, model_id)
     VALUES ($1, $2, 'RECEPCIONADO_BODEGA_GENERAL', $3, $4),
            ($5, $6, 'RECEPCIONADO_BODEGA_GENERAL', $3, $4)`,
    [seriesMixA, osOk, brandId, modelId, seriesMixB, osBad],
  );
  await client.query(
    `INSERT INTO public.prediagnosticos
       (service_order_id, clase_carcasa, detalles_cosmeticos, funcionamiento, dictamen, observaciones)
     VALUES ($1, 'A', '{}'::jsonb, '{}'::jsonb, 'reacondicionado', 'mix ok')`,
    [osOk],
  );

  let mixBlocked = false;
  let mixMsg = '';
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE serial_number = $1`,
      [seriesMixA],
    );
    await client.query(
      `UPDATE public.series SET current_status = 'in_central_warehouse' WHERE serial_number = $1`,
      [seriesMixB],
    );
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    mixMsg = e instanceof Error ? e.message : String(e);
    mixBlocked = /PREDIAG_REQUIRED_CAC/i.test(mixMsg);
  }
  const stA = await client.query<{ st: string }>(
    `SELECT current_status::text AS st FROM public.series WHERE serial_number = $1`,
    [seriesMixA],
  );
  const stB = await client.query<{ st: string }>(
    `SELECT current_status::text AS st FROM public.series WHERE serial_number = $1`,
    [seriesMixB],
  );
  results.push({
    name: 'CAC lote mixto: segunda serie sin prediag revierte TX',
    pass: mixBlocked && stA.rows[0]?.st !== 'in_central_warehouse' && stB.rows[0]?.st !== 'in_central_warehouse',
    detail: mixBlocked ? mixMsg.slice(0, 100) : 'No bloqueó mixto',
  });

  await client.end();

  const allPass = results.every((r) => r.pass);
  const sha = process.env.QA_CANDIDATE_SHA ?? 'local';
  const out = { pass: allPass, sha, results, dbUrl };
  console.log(JSON.stringify(out, null, 2));
  if (!allPass) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
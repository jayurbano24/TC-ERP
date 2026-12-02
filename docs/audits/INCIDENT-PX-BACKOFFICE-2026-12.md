# Incidente Vercel — 1 dic 2026 (PX + Backoffice CAC)

**Revisión validada en código:** `e0d9ffb` (`fix(tc-erp): agrupar consultas PX y corregir emision de eventos CAC`).  
**Rama:** `audit/architecture-integrity-2026-10-29`. Sin push/deploy/prod.

**Referencia tráfico prod:** `31e5b402` (export bodega; no es parche PX).  
**~5 800 invocaciones:** total proyecto; atribución por ruta en Vercel **pendiente** (usar `source=px_box_saved_flags` en tráfico futuro).

---

## Sesión QA — 1 dic 2026 (continuación)

### Estado inicial

| Comprobación | Resultado |
|--------------|-----------|
| `git rev-parse HEAD` | **e0d9ffb** |
| Cambios ajenos al incidente | Sin stage (ont-runs, gate, etc. siguen unstaged) |
| Docker `docker info` (inicial) | **BLOQUEADO** — `dockerDesktopLinuxEngine` no disponible |
| Docker tras arranque Desktop | **PASS** — Server 29.2.0, 30 containers |
| `assert-isolated-supabase-target` | **PASS** — `tc-erp-isolated-verify`, API **54331**, DB **54332** |

### Comandos ejecutados

```powershell
# PX automatizado (e0d9ffb)
npx vitest run --project jsdom "src/app/(erp)/recepcion/hooks/usePxBoxSavedPrediagFlags.test.tsx"

# Stack aislado + migración 299
powershell -File scripts/assert-isolated-supabase-target.ps1 -Workdir supabase/isolated
npm run supabase:isolated:reset
# Evidencia: .tmp-incident-qa-299-reset.log → línea:
#   Applying migration 299_emit_domain_event_single_signature.sql...

# Firma única en PG
psql -h 127.0.0.1 -p 54332 -U postgres -d postgres -c \
  "SELECT proname, pg_get_function_identity_arguments(p.oid) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname='public' AND proname='emit_domain_event';"
# → 1 fila, p_correlation_id text

# PostgREST emit_domain_event (service_role)
# POST http://127.0.0.1:54331/rest/v1/rpc/emit_domain_event
# → UUID 758d192b-d733-4746-9dbe-4c161b1ccd52 (sin PGRST203)

# CAC — RPC clasificación + reintento (mismo correlationId, mismo serial)
$env:ISOLATED_SUPABASE_URL='http://127.0.0.1:54331'
$env:ISOLATED_SUPABASE_ANON_KEY='<anon local>'
$env:CLASSIFY_FULL_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54332/postgres'
npx tsx scripts/qa/incident-cac-classify-isolated.mts

# UI aislado (no completada sesión manual)
npm run dev:isolated   # → http://127.0.0.1:3001
```

---

## Matriz de resultados (PASS / FAIL / BLOQUEADO / PENDIENTE)

| # | Área | Prueba | Resultado | Evidencia |
|---|------|--------|-----------|-----------|
| 1 | **299** | `supabase:isolated:reset` aplica **299** | **PASS** | Log confirma `299_emit_domain_event_single_signature.sql` |
| 2 | **299** | `normalize_equipment_serial` en reset previo | **PASS** | `20261022180000_ensure_normalize_equipment_serial` aplicada (sin error) |
| 3 | **299** | Una sola firma `emit_domain_event`, 5.º arg `text` | **PASS** | 1 fila en `pg_proc` |
| 4 | **PostgREST** | RPC `emit_domain_event` sin ambigüedad | **PASS** | HTTP 200 + UUID retornado |
| 5 | **PX** | Tests hook (3) debounce / source / caja | **PASS** | 3/3 vitest jsdom |
| 6 | **PX** | Dos pestañas + conteo GET manual | **PENDIENTE** | Requiere sesión Recepción PX en :3001 (credenciales operador no automatizadas en esta sesión) |
| 7 | **CAC** | `POST /api/v1/backoffice/classify-equipment-batch` (Next) | **PENDIENTE** | No ejecutado; flujo cubierto vía RPC PostgREST + GoTrue (véase 8) |
| 8 | **CAC** | Clasificación guardada + evento dominio | **PASS** | Script QA: `osAfterFirst: 1`, `domainEventsAfterFirst: 2` |
| 9 | **CAC** | Reintento mismo lote/correlationId | **PASS** parcial | `osCountMainSerial` permanece **1** (sin OS duplicada); `domainEvents` **2 → 3** (+1 evento) — **no idempotente en eventos** |
| 10 | **CAC** | Emisión TS tras RPC fallida (simulación) | **PENDIENTE** | Fase posterior; riesgo documentado abajo |
| 11 | **Conciliación prod** | SQL solo lectura | **PENDIENTE** | No ejecutar en prod en esta sesión |

---

## CAC — detalle reintento (`correlationId` ejemplo `qa-incident-1796175198962`)

| Métrica | Antes | Tras 1.er RPC | Tras reintento |
|---------|-------|---------------|----------------|
| `service_orders` (snapshot) | 0 | 1 | 1 |
| OS con serial `QA-INC-001` | 0 | 1 | **1** |
| `domain_events` (classified / batch, mismo correlation) | 0 | 2 | **3** |

**Conclusión:** la persistencia de clasificación es estable en reintento; los eventos de dominio **pueden duplicarse** si se repite el RPC con el mismo correlation/serial (limitación previa al parche 299; mitigación transaccional TS+SQL — fase posterior).

---

## PX — comportamiento validado (automático)

| Escenario | Solicitudes GET esperadas | Test |
|-----------|---------------------------|------|
| Ráfaga de ids &lt; 520 ms | ≤ 2 | **PASS** |
| `source=px_box_saved_flags` | presente en query | **PASS** |
| Cambio de `boxScopeKey` con respuesta lenta | estado = caja nueva | **PASS** |

Comparativa con `31e5b402`: sin hook, **~1 GET por escaneo**; con `e0d9ffb`, burst acotado por debounce **450 ms**.

---

## Riesgo residual (sin cambio en e0d9ffb)

- Clasificación SQL en transacción; emisión TS/Audit (`emitCacDomainEvent`) **después** del RPC — fallo TS puede dejar hueco de evento CAC cliente aunque SQL haya commitido (fase posterior: outbox en misma unidad).
- Reintento de lote: OS no duplica en prueba; eventos sí pueden incrementar.

---

## Dictamen final

| Gate | Estado |
|------|--------|
| Migración **299** en Supabase aislado | **PASS** |
| PostgREST `emit_domain_event` | **PASS** |
| PX automatizado | **PASS** |
| PX manual (2 pestañas) | **PENDIENTE** |
| CAC vía API HTTP Next | **PENDIENTE** |
| CAC RPC + eventos + reintento | **PASS** con limitación en duplicado de eventos |

### Veredicto: **SOLO QA** (no candidato a producción completo aún)

- **Aplicación (Vercel):** despliegue posible en **QA/preview** con `e0d9ffb`; producción **no** hasta PX manual (2 pestañas) y, si aplica, `POST classify-equipment-batch` en :3001.
- **Migración 299 en producción:** **no** — validada solo en aislado; requiere ventana aprobada.
- **Conciliación prod:** SQL preparado abajo; **no ejecutar** sin ventana.

---

## Conciliación producción (solo lectura — NO ejecutar sin ventana)

```sql
WITH classified AS (
  SELECT s.id AS series_id, s.serial_number, so.id AS os_id, so.reception_id, so.created_at
  FROM public.service_orders so
  JOIN public.series s ON s.id = so.main_series_id
  WHERE so.created_at >= timestamptz '2026-12-01 00:00:00-06'
    AND so.created_at <  timestamptz '2026-12-02 00:00:00-06'
    AND so.reception_id IS NOT NULL
),
events AS (
  SELECT aggregate_id
  FROM public.domain_events
  WHERE event_type IN (
    'equipment.classified',
    'cac.equipment.classified',
    'cac.series.classified',
    'cac.classify.batch_completed'
  )
    AND occurred_at >= timestamptz '2026-12-01 00:00:00-06'
)
SELECT c.serial_number, c.os_id, c.reception_id, c.created_at
FROM classified c
LEFT JOIN events e
  ON e.aggregate_id IN (c.os_id::text, c.series_id::text, c.reception_id::text)
WHERE e.aggregate_id IS NULL
ORDER BY c.created_at DESC
LIMIT 500;
```

```sql
SELECT proname, pg_get_function_identity_arguments(oid) AS args
FROM pg_proc
JOIN pg_namespace n ON n.oid = pronamespace
WHERE n.nspname = 'public' AND proname = 'emit_domain_event';
```
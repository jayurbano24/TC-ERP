# Incidente Vercel — 1 dic 2026 (PX + Backoffice CAC)

**Revisión validada en código:** `e0d9ffb` (`fix(tc-erp): agrupar consultas PX y corregir emision de eventos CAC`).  
**Rama:** `audit/architecture-integrity-2026-10-29`. Sin push/deploy/prod.

**Referencia tráfico prod:** `31e5b402` (export bodega; no es parche PX).  
**~5 800 invocaciones:** total proyecto; atribución por ruta en Vercel **pendiente** (usar `source=px_box_saved_flags` en tráfico futuro).

---

## Sesión QA — 2 dic 2026 (continuación desde `e0d9ffb`)

### Estado inicial

| Comprobación | Resultado |
|--------------|-----------|
| `git rev-parse HEAD` | **e0d9ffb** |
| Next aislado `:3001` | **200** `/api/health` |
| Supabase aislado | API **54331**, DB **54332** (`.env.isolated.qa`) |

### Comandos ejecutados (esta sesión)

```powershell
# Variables aisladas
Get-Content .env.isolated.qa | ForEach-Object { ... }  # ver sesión anterior
$env:CLASSIFY_FULL_DATABASE_URL='postgresql://postgres:postgres@127.0.0.1:54332/postgres'
$env:LAB_GATE_E2E_BASE_URL='http://127.0.0.1:3001'

npx tsx scripts/qa/incident-px-two-tabs-isolated.mts
npx tsx scripts/qa/incident-next-classify-api.mts
npx tsx scripts/qa/incident-reconciliation-synthetic-isolated.mts
```

Evidencia JSON local (no commitear): `.tmp-incident-px-two-tabs.json`, `.tmp-incident-next-classify.json`, `.tmp-incident-recon-synth.json`.

---

## Matriz de resultados (PASS / FAIL / BLOQUEADO / PENDIENTE)

| # | Área | Prueba | Resultado | Evidencia |
|---|------|--------|-----------|-----------|
| 1 | **299** | Migración + `emit_domain_event` (sesión previa) | **PASS** | Sin regresión en esta sesión |
| 2 | **PX** | Vitest hook debounce / caja / `source` | **PASS** | **3/3** jsdom (`usePxBoxSavedPrediagFlags.test.tsx`) |
| 3 | **PX** | Endpoint `:3001` — dos clientes HTTP + `source=px_box_saved_flags` | **PASS** | tab-A **8** + tab-B **6** GET **200** (14 total); **los 14 GET del script no miden debounce** (sin hook montado) |
| 4 | **PX** | Dos pestañas reales UI con `usePxBoxSavedPrediagFlags` | **PENDIENTE** | Requiere operador en Recepción PX; vitest cubre coalescing **450 ms** |
| 5 | **CAC** | `POST /api/v1/backoffice/classify-equipment-batch` — persistencia | **PASS** | HTTP **200**; OS creada (`QA-NEXT-852899`) |
| 6 | **CAC** | Reintento mismo body/`correlationId` — idempotencia OS | **PASS** | OS por serial: **1 → 1** |
| 7 | **CAC** | Reintento — idempotencia eventos | **FAIL** | `domain_events`: **5 → 9**; ver tabla de duplicados abajo |
| 8 | **CAC** | RPC directo + reintento (sesión previa) | **PASS** parcial | OS estable; eventos **2→3** |
| 9 | **Conciliación** | SQL v2 + prueba sintética aislada | **PASS** | `gapRows: 1`, `stillFlagsMissingSeries: true` |
| 10 | **Conciliación prod** | Ejecución ventana prod | **PENDIENTE** | No ejecutar sin aprobación |

---

## Eventos CAC — tipos canónicos (código)

| Origen | `event_type` | `aggregate_type` | `aggregate_id` |
|--------|----------------|------------------|----------------|
| SQL `classify_equipment_batch_tx` | `equipment.classified` | `service_order` | OS uuid |
| SQL cierre lote | `equipment.batch_classified` | `reception` | reception uuid |
| TS `auditClassifiedSeries` | `cac.series.classified` | `series` | series uuid |
| TS `auditClassifyBatchCompleted` | `cac.classify.batch_completed` | `reception` | reception uuid |

Los eventos de **lote** (`equipment.batch_classified`, `cac.classify.batch_completed`) **no** sustituyen `equipment.classified` ni `cac.series.classified` por unidad (validado en script sintético).

---

## PX — sesión `:3001` (script `incident-px-two-tabs-isolated.mts`)

| Escenario | GET tab-A | GET tab-B | `source=px_box_saved_flags` | Notas |
|-----------|-----------|-----------|----------------------------|--------|
| Ráfaga misma caja BOX-1 | 8 | 6 | **14/14** | HTTP 200; último escaneo reflejado en última URL |
| Cambio BOX-A → BOX-B (tab-A) | 2 | — | **2/2** | Último id `e0000000-…00000200` (BOX-B) |

Comparativa con `31e5b402`: sin hook, ~1 GET/escaneo en UI; con `e0d9ffb` el hook acota por pestaña (**vitest ≤2 GET/tab en ráfaga &lt;520 ms**).

**Importante:** el script `incident-px-two-tabs-isolated.mts` solo cuenta GET HTTP; **no** monta `usePxBoxSavedPrediagFlags`. Los **14 GET** (8+6) **no** son evidencia de debounce en UI — queda **PENDIENTE** validación en dos pestañas de navegador reales.

---

## CAC — `POST` Next + reintento (`correlationId` `qa-next-api-1796175852899`)

| Métrica | Antes | Tras 1.er POST | Tras reintento |
|---------|-------|----------------|----------------|
| HTTP status | — | **200** | **200** |
| OS serial `QA-NEXT-852899` | 0 | **1** | **1** |
| Filas `domain_events` (corr. `qa-next-api-1796175852899%`) | 0 | **5** | **9** |

**Tras 1.er POST (orden):**

1. `equipment.batch_classified` → reception  
2. `equipment.classified` → service_order (`0ecb8380-…`)  
3. `cac.series.classified` → series (×2 series del lote)  
4. `cac.classify.batch_completed` → reception  

`correlation_id` efectivo en RPC/TS: `qa-next-api-1796175852899:u1` (sufijo por unidad en runner).

**Reintento:** mismo payload y `correlationId` → persistencia **idempotente** (misma OS `0ecb8380-eeaa-48ba-932c-8b09dfae0667`); **sin** segunda fila `equipment.classified` (reutilización SQL). Emisión TS/SQL de lote **sí** repite → **+4** filas en `domain_events`.

| Idempotencia | Resultado |
|--------------|-----------|
| **OS / clasificación persistida** | **PASS** — **1 → 1** |
| **Eventos dominio** | **FAIL** — **5 → 9** |

**Cuatro eventos duplicados en reintento** (mismo `correlation_id` `qa-next-api-1796175852899:u1`, segunda ocurrencia tras el 1.er POST):

| `event_type` | `aggregate_type` | `aggregate_id` |
|--------------|------------------|----------------|
| `equipment.batch_classified` | `reception` | `10000000-0000-4000-8000-000000000001` |
| `cac.series.classified` | `series` | `8886a598-faed-4c6f-9f20-dd74c035ccf5` |
| `cac.series.classified` | `series` | `617aac5f-825b-4d1a-8d84-17ff0228947b` |
| `cac.classify.batch_completed` | `reception` | `10000000-0000-4000-8000-000000000001` |

**No duplicado en reintento:** `equipment.classified` / `service_order` / `0ecb8380-eeaa-48ba-932c-8b09dfae0667` (permanece en **1** fila).

Corrección de idempotencia de eventos: **siguiente cambio** (fuera de este commit de evidencia).

---

## Conciliación producción (solo lectura — NO ejecutar sin ventana)

SQL v2: [`docs/audits/sql/incident-classify-reconciliation-readonly.sql`](sql/incident-classify-reconciliation-readonly.sql)

- **Total:** query `gaps` con conteos `missing_equipment_classified` / `missing_cac_series_classified`.  
- **Detalle paginable:** descomentar bloque `LIMIT/OFFSET` en el mismo archivo.  
- **Prod:** ejecución **PENDIENTE**.

Prueba sintética aislada (`incident-reconciliation-synthetic-isolated.mts`): insertar solo `equipment.batch_classified` + `cac.classify.batch_completed` + `equipment.classified` → sigue reportando hueco de **`cac.series.classified`** (`pass: true`).

---

## Riesgo residual

- Emisión TS tras RPC en transacciones distintas (outbox — fase posterior).  
- Reintento de lote (HTTP o RPC): OS estable; **eventos duplicables**.

---

## Dictamen final

| Gate | Estado |
|------|--------|
| **299** + PostgREST | **PASS** (sesión previa) |
| PX vitest **3/3** + endpoint dos clientes HTTP | **PASS** |
| PX dos pestañas UI con hook | **PENDIENTE** |
| CAC Next — persistencia + idempotencia OS | **PASS** (**1 → 1**) |
| CAC Next — idempotencia eventos | **FAIL** (**5 → 9**) |
| Conciliación SQL v2 (sintético) | **PASS** |
| Conciliación SQL v2 (prod) | **PENDIENTE** |

### Veredicto: **SOLO QA**

**Bloqueante exacto para producción:** reintento del mismo lote vía `POST /api/v1/backoffice/classify-equipment-batch` duplica **4** eventos de dominio (`equipment.batch_classified`, `cac.series.classified` ×2, `cac.classify.batch_completed`) aunque la OS no se duplique — no desplegar a producción hasta corregir idempotencia de eventos (próximo cambio) o acordar política de reintento.

Además **PENDIENTE:** PX en dos pestañas reales con hook montado; ejecución conciliación SQL v2 en prod.

---

## Anexo — verificación firma `emit_domain_event` (aislado)

```sql
SELECT proname, pg_get_function_identity_arguments(oid) AS args
FROM pg_proc
JOIN pg_namespace n ON n.oid = pronamespace
WHERE n.nspname = 'public' AND proname = 'emit_domain_event';
```
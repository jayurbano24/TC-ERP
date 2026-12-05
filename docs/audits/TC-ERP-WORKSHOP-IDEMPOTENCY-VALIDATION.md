# TC-ERP — Validación idempotencia y concurrencia Taller

**Fecha:** 2026-12-04  
**Commits:** `e9a4894` (P1) + gate final (replay + harness + G5)  
**Alcance:** Guardar → `operate-batch` → RPC **289**. Backoffice ZTE **excluido**.

---

## 1. Causa raíz

| Factor | Efecto |
|--------|--------|
| `loading` = cola, no envío | Guardar activo durante prereq async |
| Sin lock antes del 1.er `await` | Doble POST (~12 ms) |
| Sin `idempotency_key` en cliente | 2.º POST → **409** tras éxito del 1.er |
| Pre-check Node (gate final) | Riesgo de bloquear **replay** tras commit → corregido |

---

## 2. Entorno aislado (gate final)

| Verificación | Resultado |
|--------------|-----------|
| Stack `tc-erp-isolated-verify` | `supabase-isolated-reset.ps1` OK |
| API | `http://127.0.0.1:54331` |
| PostgreSQL | `127.0.0.1:54332` |
| URL productiva `gpvocfptmsskgfpacadl` | **No** usada en tests PG efímeros ni reset isolated |

---

## 3. Correcciones (P1 + gate)

### P1 (`e9a4894`)

Lock síncrono, keys por lote, API key obligatoria, UX mismatch, docs.

### Gate final

1. **Replay:** si existe fila en `workshop_operate_idempotency` (mismo `operator_id` + key), se **omiten** pre-check de etapa y validaciones Node; la RPC devuelve resultado cacheado.
2. **Harness PG:** enum `series_status` en efímero (alineado a migración 289).
3. **Test G5:** replay con serie ya en `in_qc` — 1 audit.
4. **API legacy:** `400` + `code: IDEMPOTENCY_KEY_REQUIRED` y mensaje **Ctrl+F5** (sin claves server-side aleatorias).

---

## 4. Compatibilidad de despliegue

| Escenario | Comportamiento | Estrategia |
|-----------|----------------|------------|
| UI nueva + API nueva | Key por intento, reintento conserva keys | Despliegue **atómico** (mismo release) |
| Pestaña antigua sin key | HTTP **400** `IDEMPOTENCY_KEY_REQUIRED` | Operador recarga Taller; no operar hasta refresh |
| API sin UI nueva | N/A | No desplegar API sola sin UI |
| Replay red | Misma key → **200** + mismo JSON | No generar key nueva por reintento |

---

## 5. Matriz escenarios 1–15 (conciliación)

Leyenda: **PG** = `workshopOperateBatchTx.pg.test.ts`; **D** = diseño/código; **M** = QA manual pendiente.

| # | Escenario | POST esp. | HTTP | Transición | Audit/eventos | Operador | Veredicto |
|---|-----------|-----------|------|------------|---------------|----------|-----------|
| 1 | Doble clic 12 ms | 1 efectivo | 1×200 | 1 | 1 audit | éxito | **D PASS** — lock ref |
| 2 | Doble envío 1 s | 1 | 1×200 | 1 | 1 | éxito | **D PASS** |
| 3 | Teclado + botón | — | — | — | — | — | **M BLOCKED** |
| 4 | Dos pestañas | 2 sin coord. keys | 200+409 o 200+replay* | 1 si misma key pestañas | riesgo 2 keys | confuso | **M BLOCKED** — refrescar |
| 5 | Dos operadores misma OS | 2 | 200 + CONFLICT | 1 | 1 | 2.º bloqueado | **PG PASS** G4 sesiones |
| 6 | Timeout post-commit | 2 misma key | 200+200 | 1 | 1 | éxito 2.º | **PG PASS** G5 |
| 7 | Misma key payload distinto | 2 | 200 + CONFLICT RPC | 1 | 1 | error 2.º | **PG PASS** |
| 8 | Conflicto estado legítimo | 2 sin key / distinta | 409 | 0 en 2.º | sin audit 2.º | error + refresh UX | **PG PASS** G4 obsoleto + UX |
| 9 | Diagnóstico inicial | 1 | 200 | in_workshop→in_qc | 1 | éxito | **PG PASS** G3 |
| 10 | Reparación | — | — | in_qc→in_validation | — | — | **M** (misma RPC; no corrida PG dedicada) |
| 11 | Reacondicionamiento | — | — | — | — | — | **M** |
| 12 | Control de Calidad | — | — | — | — | — | **M** |
| 13 | Bitácora / eventos | — | 200 | — | 1:1 audit G3 | — | **PG PASS** |
| 14 | Liberación lock tras error | — | — | — | — | UI usable | **D PASS** `finally release` |
| 15 | Gates G1 outcomes | — | — | — | — | — | **PG PASS** G1 |

\*Dos pestañas deben cada una generar su propio intento; no compartir keys entre pestañas.

### KPI / 409

Los 409 técnicos **no** crean `CONTROL DE CALIDAD COMPLETADO` ni rechazo QC; no impactan bonificación (sin cambio de reglas).

---

## 6. Pruebas ejecutadas (evidencia)

| Suite | Comando | Resultado |
|-------|---------|-----------|
| Unit idempotency | `vitest` `workshopIdempotency.test.ts` | 3/3 PASS |
| Unit RPC service | `workshopOperateService.rpc.test.ts` | 2/2 PASS |
| Integración PG taller | `vitest.pg.config.ts` `workshopOperateBatchTx.pg.test.ts` | **17/17 PASS** (incl. G5) |
| `npm run test:integration:workshop-operate` | Con `ISOLATED_SUPABASE_URL`, `ISOLATED_SUPABASE_SERVICE_ROLE_KEY`, `ISOLATED_SUPABASE_ANON_KEY` desde `supabase status --workdir .supabase-isolated-work` | **42/42 PASS** (17 taller + lab-gate regresión) |

Harness fix: `workshopOperateEphemeralHarness.ts` — tipo `series_status`.

---

## 7. Dictámenes por gate

| Gate | Dictamen | Notas |
|------|----------|--------|
| **Implementación** | **PASS** | P1 + replay bypass + lock |
| **Integración PostgreSQL (289)** | **PASS** | 17/17 workshop PG |
| **QA funcional (UI 3–4, 10–12)** | **BLOCKED** | Playwright / operador en `dev:isolated` |
| **Concurrencia / idempotencia** | **PASS** | G4, G5, G4 CONFLICT payload |
| **Compatibilidad despliegue** | **PASS** | Estrategia atómica + 400 refresh |
| **Autorización productiva** | **NO-GO** | Sin push/deploy aprobado |

### GO global

**NO-GO producción** hasta completar QA manual M (escenarios 3–4, 10–12) en isolated.  
**GO técnico** para merge interno / staging con despliegue atómico UI+API.

---

## 8. Rollback

Revert commits `fix(workshop):…` (sin migración SQL nueva).

---

## 9. Referencia SQL

```sql
SELECT id, action, created_at, new_values->>'idempotency_key' AS idem
FROM erp_audit_logs
WHERE module = 'Taller' AND record_id = :series_id
ORDER BY created_at DESC;

SELECT idempotency_key, operator_id, request_hash
FROM workshop_operate_idempotency
WHERE idempotency_key = :uuid;
```
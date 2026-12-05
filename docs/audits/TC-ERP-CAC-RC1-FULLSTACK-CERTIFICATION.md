# TC-ERP — RC1 Full-Stack Certification Gate

**Fecha:** 2026-12-05  
**RC1 commit:** `ee2a29229ff56a96401a1e098f28be1d9ccdb165`  
**Worktree:** `C:\Users\Usuario01\TC-ERP-cac-classify`  
**Dictamen:** **PARTIAL** (véase bloqueadores)

---

## G1 — Infraestructura

| Check | Resultado |
|-------|-----------|
| Rama `fix/cac-classify-structured-failure` | PASS |
| Commit `ee2a292…` | PASS |
| Working tree clean (post-RC1) | PASS (evidencia gate en commit cert separado) |
| Supabase aislado `tc-erp-isolated-verify` | PASS — API `127.0.0.1:54331`, DB `54332` |
| Proceso Next `:3001` | **Hardening** — `TC-ERP-security-hardening\node_modules\next` (no RC1 app) |
| Prod / push / deploy | No utilizado |
| Reset aislado | **No ejecutado** (stack compartido con otros worktrees) |
| Migración RC1 vs 308–310 | `311_cac_classify_structured_total_rejection.sql` **no importa** 308–310 |

### Colisión de numeración 311 (crítica operativa)

El ledger aislado registra versión `311` = **Hardening** `311_sh01_lab_station_device_auth.sql` (rama `security-hardening`), no el archivo CAC homónimo. Para certificar RC1 en el stack compartido se aplicó **OOB** (solo función):

`psql -f supabase/migrations/311_cac_classify_structured_total_rejection.sql` → `CREATE FUNCTION` OK.

**Riesgo despliegue:** en merge a `main`, renumerar o coordinar CAC vs Hardening antes de `supabase db reset` único.

---

## Matriz final RC1

| Área | PASS/FAIL | Notas |
|------|-----------|-------|
| **SQL** | **PASS** | Audit `rc1-sql-certify.mts`: permisos, `rejected_all`, 0 mutaciones en rechazo total |
| **RPC** | **PASS** | PostgREST + SQL directo; preflight rechazo total estructurado |
| **API** | **PARTIAL** | Contrato vía PostgREST/`mapClassifyRpcPayload` PASS (`rc1-http-contract-gate.mts`); ruta Next **no** probada en binario RC1 (`:3001` = Hardening) |
| **UI** | **PARTIAL** | Harness `classify-error-presentation-isolated.mts` + `humanizeClassifySkipError` PASS; sin Playwright Backoffice en RC1 Next |
| **Security** | **PASS** | `anon` sin EXECUTE; writer no callable; `service_role` sin bypass `auth.uid()` |
| **Compatibilidad** | **PASS** | HTTP 200 + `rejected_all` → `rejectedAll`, sin `data`, con `error`/`skippedErrors` |
| **Typecheck** | **PARTIAL** | `tsc --noEmit` repo: FAIL preexistente; **0 errores** en paths RC1 (`classify-*-batch*`, `equipment-unit.types`, `cacClassify*`) tras fix regex en migration test |
| **Build** | **PASS** | `npm run build` OK en worktree RC1 |
| **Mutaciones indebidas (rechazo total)** | **0** | SQL cert + HTTP gate `G4-zero-mutations` |
| **Eventos duplicados (rechazo total)** | **0** | `classifyEventsDelta: 0` en SQL cert |

---

## G3 — Escenarios (aislado PostgREST)

Script: `scripts/qa/rc1-http-contract-gate.mts` — **11/11 PASS**

| # | Escenario | ID gate |
|---|-----------|---------|
| 1 | Clasificación completa | G3-1-complete |
| 2 | Rechazo total | G3-2-total-reject |
| 3 | Clasificación parcial | G3-3-partial |
| 4 | Duplicado en lote | G3-4-batch-duplicate |
| 5 | ACTIVE_MAIN_SERIAL_RACE | Cubierto QA presentation; writer race no repetido en gate HTTP |
| 6 | PARTIAL_SERIAL_MATCH | G3-6-PARTIAL_SERIAL_MATCH (`active_os` presente) |
| 7 | EQUIPMENT_IDENTITY_MISMATCH | G3-7-EQUIPMENT_IDENTITY_MISMATCH |
| 8 | Error técnico | Auth vacío / RAISE — no regresión en runner tests |
| 9 | Sin autorización | G3-9-unauthorized |
| 10–11 | Concurrencia / replay | Ephemeral integration 23/23 + G3-11-replay |

`run-classify-fullstack.ps1`: HTTP auth **5 FAIL** en DB compartida contaminada (snapshot global ~50 OS QA Taller); repair-path + rpc adapter PASS. Shared-serial full-schema omitido del script (usar ephemeral).

---

## G4 — Contrato HTTP (rechazo total)

| Assert | PASS |
|--------|------|
| `rejected_all` en JSON | ✓ |
| `mapClassifyRpcPayload.rejectedAll` | ✓ |
| Sin `data` / `unitsProcessed === 0` | ✓ |
| Sin nuevas OS/series en rechazo | ✓ |
| `errors[]` preservado | ✓ |
| `Ref. soporte` en presentación | ✓ (G5-toast-partial) |

### Defecto preexistente (commit 2 — **no ocultar**)

`completeCurrentGuides` sigue marcando `reception_guides` **CLASIFICADO** antes de `persistEquipmentOnComplete`. RC1 **no** corrige integridad de guía; un rechazo total ya no pierde `errors[]`, pero la guía puede quedar visualmente inconsistente hasta commit 2.

---

## G6 — TypeScript / Build

- `npx tsc --noEmit`: falla por deuda global (taller, lab, parts, …); **no atribuible a RC1** en paths CAC tocados.
- `npm run build`: **PASS**.

---

## Bloqueadores para **CERTIFIED** pleno

1. Renumerar o coordinar migración CAC vs Hardening `311` en línea única de migraciones.
2. Aplicar RC1 en aislado vía `db reset` desde rama CAC **o** pipeline que aplique el SQL CAC sin confundir ledger.
3. Ejecutar `classifyEquipmentHttpAuth` con DB limpia o snapshots acotados por recepción de prueba.
4. Levantar `npm run dev:isolated` desde **worktree RC1** (p. ej. `:3002`) y smoke `POST /api/v1/backoffice/classify-equipment-batch`.
5. Playwright Backoffice opcional para toast end-to-end.

---

## Riesgos residuales

| ID | Riesgo |
|----|--------|
| R-311 | Colisión nombre migración 311 CAC vs SH01 |
| R-SHARED-ISO | Stack aislado compartido entre worktrees |
| R-GUIDE | CLASIFICADO anticipado (commit 2) |
| R-NEXT | API browser no certificada en artefacto RC1 |
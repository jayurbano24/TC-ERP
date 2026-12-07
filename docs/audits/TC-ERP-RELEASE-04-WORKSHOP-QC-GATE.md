# TC-ERP — RELEASE 04 — Workshop/QC Preview Certification Gate

**Fecha certificación:** 2026-12-06 (GT) / `2026-12-07T02:52Z`  
**Baseline `main`:** `99428a3ee2e9018f0f080faf7478fe2923417bbf`  
**Rama:** `release/04-workshop-qc-integration`  
**Commit candidato:** `f2d01cdfa8d11849bc3c82ea6873f76a0d3bbaf4`  
**Hotfix cherry-pick:** `09de19332a19a44f6637e358507f3ed1167f3ba7` ← `4a10683744e69716de2ab943d17f26887a1c8f11`  
**Producción actual (sin hotfix):** `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` · `ce55796`

---

## Dictamen G5 — Production Readiness

### **BLOCKED** (no merge / no promote)

Integración QA sólida para Taller/QC e idempotencia; faltan regresiones PX, RC1 Playwright, validación explícita de Preview (Supabase + UI) y KPI post-flujo. Ver matriz §G2.

---

## G1 — Preview

| Check | Resultado | Notas |
|---|---|---|
| Deployment Preview generado | **PASS** | `dpl_6Y3k2k15oKa44D6qrHhaetB4xzdS` |
| URL estable | **PASS** | [tc-erp-git-release-04-workshop-qc-integration-synergycores.vercel.app](https://tc-erp-git-release-04-workshop-qc-integration-synergycores.vercel.app) |
| Alias branch | **PASS** | `release-04-workshop-qc-integration` |
| Identidad commit | **PASS** | Deploy ~58s tras push rama; alineado a `f2d01cd` |
| Variables de entorno / Supabase destino | **BLOCKED** | No legible desde CLI sin dashboard; **no** ejecutar escrituras QA en Preview hasta confirmar que **no** apunta a `gpvocfptmsskgfpacadl` |
| Aislamiento datos QA | **PASS** | Gates destructivos/escritura ejecutados solo en `127.0.0.1:54331/54332` y `54431/54432` |
| Crons duplicados clones | **PASS** | `wfgw`/`rnqo`/`pxww` Cron Jobs off (operador); Preview en proyecto **`tc-erp`** lleva manifest de 6 crons — **no** equivale a clones obsoletos |
| Escrituras productivas durante pruebas | **PASS** | SQL G4 y QA workshop/RC1 contra stacks aislados; prod solo `SELECT` |

`GET /api/health` en Preview → **302** (redirección middleware; no 5xx).

---

## G2 — Certificación automatizada

| Gate | Resultado | Evidencia |
|---|---|---|
| **P0 QC `current_status`** | **PASS** | Vitest **11/11** · `workshopQcCurrentStatus.p0.test.ts` |
| **Workshop idempotency E2E** | **PASS** | `npm run test:qa:workshop-idempotency` → **7/7** · [`.tmp-workshop-idempotency-qa-evidence.json`](../../.tmp-workshop-idempotency-qa-evidence.json) @ `f2d01cd` |
| **Playwright 2 pestañas (Taller)** | **PASS** | Escenario **04** en idempotency QA: 2 contexts, HTTP 200/200, **audits=1** |
| **QA idempotency E2E** | **PASS** | Escenarios 03,04,10–12,08-409, legacy-api (7/7) |
| **RC1 CAC HTTP** | **PASS** | `npm run qa:rc1:http` — contrato **11/11** checks `pass: true` |
| **RC1 CAC SQL** | **PASS** | `npm run qa:rc1:sql` — `osDelta=0`, `seriesDelta=0`, `classifyEventsDelta=0` |
| **RC1 Playwright** | **BLOCKED** | No ejecutado en esta ventana |
| **PX dos pestañas** | **BLOCKED** | `incident-px-two-tabs-isolated.mts` — `profiles_id_fkey` (seed auth incompleto en isolated `54331`) |
| **AUTH G5 matriz 9/9** | **PASS** | `npx tsx scripts/qa/auth-g5-scenarios.mts` → G5-01..G5-09 **PASS** |
| **AUTH Vitest** | **PASS** | **11/11** (`authG5Certification` 6 + `sessionRecovery` 2 + `authCookieNamespace` 3) |
| **Build producción** | **PASS** | `npm run build` @ `f2d01cd` |
| **TypeScript diferencial** | **PASS** | Diff hotfix 5 archivos `src/`; build Next estricto sin error |

### AUTH: ¿9/9 vs 6/6?

| Métrica | Qué mide |
|---|---|
| **G5 9/9** | Matriz de **escenarios** INC-AUTH-01 (`auth-g5-scenarios.mts`): G5-01..G5-09 (aislamiento puertos, bloqueo prod local, refresh concurrente, halt, 401 GET/POST, logout local, login limpia halt). |
| **G5 6/6** | Solo tests en **`authG5Certification.test.ts`**, que automatizan **G5-03..G5-09** (no incluye G5-01/G5-02, cubiertos por `assert-qa-isolated-env` + tests de namespace). |
| **11/11 Vitest** | G5-03..09 (6) + `sessionRecovery` (2) + `authCookieNamespace` (3) = certificación unitaria completa. |

---

## G3 — Validación funcional hotfix `current_status`

### Problema original (pre-`4a10683`)

UI omitía `current_status` al adaptar fila de cola e infería desde `etapa` → `selectionMatchesWorkshopTab('qc', …)` bloqueaba **Control de Calidad** con serie en `in_validation`.

### Evidencia en esta certificación

| Capa | Evidencia |
|---|---|
| **Unit P0** | Tests `[1]`–`[11]`: API `in_validation` → `workshopQueueRowCurrentStatusFromApi` → adaptación conserva estado; QC no bloqueado indebidamente |
| **API aislada** | Idempotency QA esc. **10** reparación → `in_validation`; esc. **12** QC → `in_central_warehouse` (HTTP 200, audits=1) |
| **UI real Preview** | **BLOCKED** — no smoke manual en Vercel Preview (evitar escritura prod sin verificar env) |

**Confirmación:** `current_status` procede de **`row.current_status` API** (`workshopQueueRowCurrentStatusFromApi`), **no** desde `etapa`.

---

## G4 — Monitoreo P1 (T0–T1) — dictamen independiente

**Ventana:** `2026-12-05T03:34Z` → `2026-12-07T03:34Z` · **1033** filas `erp_audit_logs` (`module=Taller`).

| Análisis | Resultado |
|---|---|
| Duplicados reales (mismo `record_id` + `action` + segundo) | **0** clusters |
| HTTP **500** `/api/v1/workshop/*` | **0** |
| HTTP **409** `/api/v1/workshop/*` | **0** |
| Top acciones | QC completado 433; reparación corregida en QC 378; reparación completada 216 |
| KPI / bonificaciones duplicadas | **BLOCKED** — no consulta analítica KPI en esta ventana |
| Relación con hotfix `4a10683` | **Ninguna** — hotfix **no** estaba en prod durante T0–T1 |

**Dictamen P1:** volumen operativo alto y **sin** señales de duplicidad de auditoría por segundo ni 5xx/409 en API taller en la ventana; **no** sustituye certificación del hotfix ni KPI.

---

## G5 — Paquete promote (cuando pase gate)

| Ítem | Detalle |
|---|---|
| **Preview URL** | https://tc-erp-git-release-04-workshop-qc-integration-synergycores.vercel.app |
| **Commit exacto** | `f2d01cdfa8d11849bc3c82ea6873f76a0d3bbaf4` |
| **Diff vs prod web** | +382 líneas, 7 archivos (5 `src/` hotfix + 2 docs audit en rama); funcional **+188** vs `ce55796` en taller |
| **Rollback web** | Promote `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` |
| **Rollback BD** | N/A — sin migraciones; **no** revertir `316`/`317` |
| **Smoke prod propuesto** | QC aprobar + rechazar 1 serie; verificar cola + auditoría; login/logout |
| **Monitoreo post-hotfix** | ≥24h: `erp_audit_logs` duplicados, `health_metric_samples` workshop 5xx, outbox pending, KPI técnico/inspector |

### Matriz integral PASS / FAIL / BLOCKED

| # | Control | Estado |
|---|---|---|
| 1 | Preview desplegado | PASS |
| 2 | Env Preview / Supabase verificado | BLOCKED |
| 3 | P0 + E2E Taller aislado | PASS |
| 4 | RC1 HTTP+SQL | PASS |
| 5 | RC1 Playwright | BLOCKED |
| 6 | PX regresión | BLOCKED |
| 7 | AUTH G5 9/9 + 11/11 | PASS |
| 8 | Build | PASS |
| 9 | G4 P1 dictamen | PASS (acotado) |
| 10 | KPI / Preview UI smoke | BLOCKED |

---

## Acciones para desbloquear **READY FOR PRODUCTION**

1. Confirmar en Vercel Preview env → Supabase **no prod** o aceptar smoke prod controlado post-promote.
2. `npm run qa:rc1:playwright` (stack CAC `:3002` / `54431`).
3. Reparar seed PX isolated y ejecutar `incident-px-two-tabs-isolated.mts` (o equivalente).
4. Smoke manual QC en Preview **o** promote a staging con monitoreo.
5. Consulta KPI duplicados post-hotfix (ventana nueva, no T0–T1).

---

*No merge · No promote · Sin SQL · Sin escrituras productivas en QA destructivo.*
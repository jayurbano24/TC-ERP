# TC-ERP — Final Stabilization & Production Release Report

**Fecha cierre operativo:** 2026-12-06 (GT) / 2026-12-07T02:06Z  
**Producción Supabase:** `gpvocfptmsskgfpacadl`  
**Producción Web (Vercel):** `tc-erp` → `https://tc-erp.vercel.app`  
**Git `main` productivo:** `ce557962b1b2546c7ea0bd8a27bc23876ae25520` (AUTH-01) · CAC merge `36f45c6` · RC1 tip `30de60f`  
**Alcance excluido (confirmado):** D1/KPI catalog, RC2, Security Hardening `871bb95`, rotación `CRON_SECRET`, DDL adicional en prod.

---

## 1. Dictamen por release (rollback independiente)

| Release | Artefacto | Deployment producción | Dictamen | Rollback web |
|---|---|---|---|---|
| **01 — CAC** | Merge `fix/cac-classify-structured-failure` → `main` @ `36f45c6` (`30de60f`) | `dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98` (`tc-dc5cb1q4x`) | **CLOSED** | Promote `dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98` o anterior `dpl_9emmWFiHta84avXVok8f2rM8fKPe` sin tocar BD |
| **02 — AUTH-01** | Cherry-pick `d3c195a` → `a3c67bc`, `6fdf694` → `ce55796` | `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` (`tc-i92x1d76q`) · alias activo | **CLOSED** | Promote `dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98` (solo AUTH) o `dpl_9emmWFiHta84avXVok8f2rM8fKPe` |
| **03 — CRON-01** | Cron Jobs clones Vercel | `tc-erp` 6 crons intactos | **PARTIAL** | Re-habilitar crons en clones si se requiere rollback operativo (no afecta `tc-erp`) |
| **Taller/QC T1** | Monitoreo + hotfix QC `4a10683` | Prod web **no** contiene `4a10683` (solo rama `hotfix/workshop-qc-current-status`) | **PARTIAL** | N/A hasta promote QC hotfix |

### Dictamen global
**CERTIFIED WITH GAPS:** CAC web + AUTH-01 en producción con gates previos y smoke post-deploy. CRON-01 y cierre Taller/QC T1 requieren acciones/evidencia pendientes (sección 5–6).

---

## 2. RELEASE 01 — CAC (`316`/`317` + RC1 G3.5)

### Git / deploy
- `git push origin fix/cac-classify-structured-failure` (`4b4e313..30de60f`).
- `git merge --no-ff fix/cac-classify-structured-failure` en `main` → `36f45c6`.
- `git push origin main` → Vercel Production **`dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98`** (Ready).

### BD — reconciliación READ ONLY (sin re-ejecutar migraciones)
| Check | Resultado |
|---|---|
| `format_service_order_label(100000)` | `TC-100000` |
| `max(os_number)` | `100031` |
| OS 6 dígitos (`os_number >= 100000`) | `2` (`TC-100030`, `TC-100031`) |
| `format_service_order_label` en catálogo | presente (`fn_count = 1`) |
| `outbox_event` `PENDING` | `0` |

**G3.5:** Certificación previa aislada (SQL, HTTP 11/11, Playwright 12/12, fullstack 37/37, build 108/108) — sin regresión declarada en promote web.

---

## 3. RELEASE 02 — AUTH-01 (`a3c67bc` + `ce55796`)

### Git / deploy
- Cherry-pick limpio sobre `main` post-CAC.
- `git push origin main` (`36f45c6..ce55796`).
- Production alias → **`dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd`** (middleware ~113.55KB vs ~109.2KB pre-AUTH).

### Verificación post-merge (local @ `ce55796`)
| Gate | Resultado |
|---|---|
| Vitest `authG5Certification` + `sessionRecovery` + `authCookieNamespace` | **11/11 PASS** |
| `npx tsx scripts/qa/auth-g5-scenarios.mts` | **9/9 PASS** |
| `npm run build` | **PASS** |

### Smoke producción (sin credenciales)
| Endpoint | HTTP |
|---|---|
| `GET /api/health` | **200** |
| `GET /api/internal/outbox-publish` (sin `CRON_SECRET`) | **401** (esperado) |

**Smoke login/logout/tabs en browser:** no automatizado en esta ventana; comportamiento cubierto por G5 9/9 pre-deploy.

---

## 4. RELEASE 03 — CRON-01

### Estado proyectos
| Proyecto | Tráfico operativo legítimo | Crons en `vercel.json` del deploy activo | Acción |
|---|---|---|---|
| `tc-erp` | **Sí** | 6 activos | **Sin cambios** |
| `tc-erp-wfgw` | No | Config aún lista 6 paths | Crons **deshabilitados en Dashboard** (confirmación usuario) |
| `tc-erp-rnqo` | No | 6 paths en inspect JSON | **Pendiente:** deshabilitar Cron Jobs en Dashboard |
| `tc-erp-pxww` | No | 6 paths en inspect JSON | **Pendiente:** deshabilitar Cron Jobs en Dashboard |

### Métricas prod (últimos 30–60 min post-deploy AUTH)
| Métrica | Valor |
|---|---|
| `health_metric_samples` 401 en `/api/internal/*` (filtro meta) últimos 30m | **0** |
| Muestreo `http_status` `/api/internal/outbox-publish` últimos 60m | ~50 eventos (~1/min, coherente con cron canónico `tc-erp`) |
| `outbox_event` `PENDING` | **0** |

**Dictamen CRON-01:** **PARTIAL** hasta desactivar crons en **`tc-erp-rnqo`** y **`tc-erp-pxww`** y revalidar 15 min sin picos anómalos de 401.

---

## 5. Taller/QC — ventana T1

| Parámetro | Valor |
|---|---|
| T0 | `2026-12-05T03:34:00Z` |
| T1 (GT 06/12 21:34) | `2026-12-07T03:34:00Z` |
| Corte al reporte | **Antes de T1** (~`2026-12-07T02:06Z`) |
| `erp_audit_logs` módulo `Taller` post-T0 | **1033** |
| Hotfix QC `4a10683` en `main`/prod | **No** (`git branch --contains 4a10683` → solo `hotfix/workshop-qc-current-status`) |

**Dictamen Taller/QC:** **PARTIAL** — operación estable en auditoría post-T0 y sin outbox pendiente; **no** emitir **CLOSED** hasta (1) corte T1 completo y (2) SHA productivo con hotfix QC `4a10683` o liberación explícita documentada.

---

## 6. Restricciones y riesgos residuales

- **BD `316`:** rollback del `GENERATED` legacy **prohibido** (`TC-100030`/`TC-100031` en prod).
- **R1:** `tc-erp-rnqo` / `tc-erp-pxww` pueden reactivar ruido 401 hasta deshabilitar crons.
- **R2:** QC UI guard de `4a10683` sigue ausente en prod pese al gran merge CAC (sin cherry-pick del hotfix).

---

## 7. Historial de deployments (referencia)

| Fase | Deployment ID | URL | `main` (aprox.) |
|---|---|---|---|
| Pre-release | `dpl_9emmWFiHta84avXVok8f2rM8fKPe` | rollback conjunto | `91a1bc8` |
| Post CAC | `dpl_5hFU1om3BS8XemvvQU6r5ZmdQq98` | `tc-dc5cb1q4x` | `36f45c6` |
| Post AUTH (actual) | `dpl_G5XjmwwbD7byNbS1YfXf32Bo8cWd` | `tc-i92x1d76q` | `ce55796` |

---

**Firmado operativamente:** agente release TC-ERP · evidencia Supabase/Vercel/git en sesión 2026-12-06 GT.
# TC-ERP — Validación idempotencia y concurrencia Taller

**Fecha cierre QA:** 2026-12-04  
**Línea de release (post gate):** `e9a4894` → `bccc5d7` → `7145662` → *commit QA cierre (pendiente hash)*  
**Alcance:** Guardar → `operate-batch` → RPC **289** (sin migración nueva). Backoffice ZTE **excluido**.

---

## 1. Resumen ejecutivo

| Ítem | Estado |
|------|--------|
| Idempotencia cliente + replay servidor | OK |
| Integración PG | **42/42** |
| QA Playwright / API isolated | **7/7** (`npm run test:qa:workshop-idempotency`) |
| Migraciones prod adicionales | **No** — solo despliegue app sobre **289** existente |
| **GO despliegue** | **Sí**, despliegue **atómico** UI+API tras tu autorización (sin push automático) |

---

## 2. Matriz release

| Gate | Evidencia | PASS |
|------|-----------|------|
| Implementación P1 | Commits `e9a4894`–`bccc5d7` | ✓ |
| Integración PostgreSQL 289 | `npm run test:integration:workshop-operate` 42/42 | ✓ |
| QA 03–04, 10–12 | `.tmp-workshop-idempotency-qa-evidence.json` | ✓ |
| Compat legacy API | HTTP 400 `IDEMPOTENCY_KEY_REQUIRED` + texto Ctrl+F5 | ✓ |
| Build prod | `npm run build` | ✓ |
| RPC 289 en objetivo | Consulta §10 (solo lectura) | Verificar pre-cutover |

### Rollback

1. Revertir commits `fix(workshop):…` / `docs(workshop):…` / QA (sin tocar SQL 289).  
2. Redesplegar build anterior.  
3. Pestañas con UI nueva seguirán enviando `idempotency_key` (inofensivo en API vieja si se revierte solo UI — evitar rollback parcial).

---

## 3. Escenarios QA (conciliación)

**Comando:** `npm run dev:isolated` + export `ISOLATED_*` + `npm run test:qa:workshop-idempotency`

| ID | Escenario | POST | HTTP | Transición | Audits | Notas |
|----|-----------|------|------|------------|--------|-------|
| **03** | Teclado+botón | 2 | 200+200 (replay 12 ms) | 1× diag→QC | 1 | UI cola: sin fila visible (login/cola); **lock** `useWorkshopOperateSubmitLock.test.tsx` + replay API |
| **04** | Dos pestañas (misma key) | 2 | 200+200 | 1 | 1 | Playwright 2 contexts + `operate-batch` |
| **10** | Reparación | 2 | 200+200 replay | in_qc→in_validation | 1 | |
| **11** | Reacondicionamiento | 1 | 200 | ready_to_dispatch→in_validation | 1 | |
| **12** | QC listo | 1 | 200 | in_validation→in_central_warehouse | 1 | Sin KPI rechazo |
| **08** | Conflicto legítimo | 2 | 200+409 | 1 | 1 | 2.º POST etapa obsoleta |
| **legacy** | Sin `idempotency_key` | 1 | 400 | 0 | 0 | Sin mutación OS |

**KPI / 409:** 409 técnicos no insertan `CONTROL DE CALIDAD COMPLETADO` ni afectan bonificación.

**Isolated QA:** `ensureAuthzReadGrantsForQa` aplica `GRANT SELECT` a `service_role` solo en stack local 54332 (no script prod).

---

## 4. Compatibilidad despliegue

| Caso | Comportamiento |
|------|----------------|
| UI nueva + API nueva | Flujo nominal |
| Pestaña vieja | 400 + mensaje refresh; **sin** escritura parcial |
| Despliegue | **Atómico** mismo release (Vercel) |

---

## 5. Defectos corregidos en cierre QA

1. **Replay:** omitir pre-check de etapa si existe fila en `workshop_operate_idempotency` (`bccc5d7`).  
2. **Bearer en `operate-batch`:** cliente Supabase con JWT cuando no hay cookies (`supabaseClientForApiAuth`).  
3. **Harness PG** enum `series_status` + test G5.

---

## 6. Pruebas de regresión (evidencia)

| Suite | Resultado |
|-------|-----------|
| `workshopIdempotency.test.ts` | 3/3 |
| `workshopOperateService.rpc.test.ts` | 2/2 |
| `useWorkshopOperateSubmitLock.test.tsx` | 1/1 |
| `test:integration:workshop-operate` | **42/42** |
| `test:qa:workshop-idempotency` | **7/7** |
| `npm run build` | OK |

`tsc --noEmit` global: ruido preexistente en `scripts/qa/*` y otros módulos; **sin regressions nuevas** en paths taller tocados.

---

## 7. Dictámenes finales

| Gate | Veredicto |
|------|-----------|
| Implementación | **PASS** |
| Integración PostgreSQL (289) | **PASS** |
| QA funcional (03–04, 10–12) | **PASS** (03 UI cola documentado; lock + API) |
| Concurrencia / idempotencia | **PASS** |
| Compatibilidad despliegue | **PASS** |
| Autorización productiva (push/deploy) | **Pendiente tu OK** |

### **GO global**

**GO** para empaquetar y promover a producción con despliegue atómico, tras:

1. Confirmar RPC 289 en prod (§10).  
2. Tu autorización explícita de push/deploy.

---

## 8. Causa raíz original

Doble POST sin lock ni `idempotency_key` → 409 tras éxito silencioso del primero.

---

## 9. Referencia SQL reconciliación

```sql
SELECT id, action, created_at, new_values->>'idempotency_key' AS idem
FROM erp_audit_logs
WHERE module = 'Taller' AND record_id = :series_id
ORDER BY created_at DESC;

SELECT idempotency_key, operator_id, request_hash
FROM workshop_operate_idempotency
WHERE idempotency_key = :uuid;
```

---

## 10. Verificación RPC 289 en entorno objetivo (solo lectura)

Antes del deploy en **producción** (no ejecutar migraciones desde este paquete):

```sql
SELECT count(*)::int AS n
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'workshop_operate_batch_tx';
-- Esperado: n >= 1

SELECT count(*)::int AS n FROM information_schema.tables
WHERE table_schema = 'public' AND table_name = 'workshop_operate_idempotency';
-- Esperado: 1
```

Script de revisión cutover: `supabase/scripts/cutover_289_workshop_operate_prod_review.sql`.
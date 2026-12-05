# TC-ERP — Validación idempotencia y concurrencia Taller

**Fecha:** 2026-12-04  
**Alcance:** Flujo común **Guardar** → `handleCompleteOperation` → `operateWorkshopInBatches` → `POST /api/v1/workshop/operate-batch` → `workshop_operate_batch_tx` (migración 289).  
**Excluido:** incidente Backoffice ZTE (tarea independiente).

---

## 1. Causa raíz

| Factor | Efecto |
|--------|--------|
| `loading` del drawer = carga de **cola**, no envío | Botón Guardar activo durante `validateWorkshopPrerequisitesViaApi` y primer `fetch` |
| Sin `ref`/lock antes del primer `await` | Doble clic / Enter / 12 ms → dos POST |
| Cliente **no** enviaba `idempotency_key` | Segundo POST tras éxito del primero → RPC ve estado ya migrado → **409** (`TRANSITION_NOT_ALLOWED` / `CONFLICT`) aunque la OS ya avanzó |
| UX ante 409 | Toast de error sin refrescar cola ni distinguir “ya confirmado” vs conflicto real |

La RPC y tabla `workshop_operate_idempotency` ya implementaban G4 (replay misma key → mismo resultado, un audit). El gap era **cliente + bloqueo síncrono**.

---

## 2. Archivos modificados

| Área | Archivo |
|------|---------|
| UI lock | `src/modules/workshop/client/useWorkshopOperateSubmitLock.ts` |
| UI flujo | `src/app/(erp)/produccion/taller/page.tsx` |
| Drawer | `src/app/(erp)/produccion/taller/components/OperationDrawer.tsx` |
| API client | `src/lib/api/workshopOperate.ts` |
| API route | `src/app/api/v1/workshop/operate-batch/route.ts` |
| Servicio | `src/modules/workshop/server/workshopOperateService.ts` |
| Idempotencia | `src/modules/workshop/shared/workshopIdempotency.ts` (+ test) |
| Reconciliación UX | `src/modules/workshop/shared/workshopTabStatus.ts` |
| Tests | `src/modules/workshop/server/workshopOperateService.rpc.test.ts` |

**Sin cambios** a migración 289, RLS, gates lab, Orderry.

---

## 3. Corrección aplicada

### Frontend

- `tryAcquire()` **síncrono** antes de cualquier `await` (tras validaciones locales).
- `operateSubmitting` desacoplado de `loading` (tabla).
- `resolveOperateAttemptKeys` + estado `operateAttemptKeys` (reintento mismo intento; clear en éxito / mismatch).
- Comprobación `selectionMatchesWorkshopTab` antes de prereq (cola stale).
- `finally`: `release()` del lock siempre.

### API

- `idempotency_key` **obligatorio** (UUID) en body; header `Idempotency-Key` debe coincidir.
- Respuesta incluye `fromStatus`, `toStatus`, `sourceTab`, `targetTab`, `serviceOrderIds` para refresh.

### Servidor

- Pre-check de estado esperado por acción (mensaje operativo alineado a RPC).
- Pasa `p_idempotency_key` a la RPC (sin sintetizar en servidor).

### UX 409 / mismatch

- Si el mensaje es mismatch de etapa: cierra drawer, limpia selección, **invalida counts + `fetchTasks()`**.
- No muestra éxito sin respuesta 200 verificable.
- Replay idempotente: segundo POST con **misma key** → **200** y un solo audit (cubierto por tests PG existentes G4).

---

## 4. Integridad KPI (fase 5)

- Los **409** por transición inválida **no** insertan fila en `erp_audit_logs` (falla antes o en RPC sin completar auditoría).
- KPI QC SSOT sigue contando solo `CONTROL DE CALIDAD COMPLETADO` con `listo` / `rechazado_qc` (`workshopQcResultPolicy`); un 409 en Reparación **no** es rechazo QC ni falla de inspector.
- Sin cambio a reglas de bonificación.

---

## 5. Pruebas

### Ejecutadas (local)

| Prueba | Resultado |
|--------|-----------|
| `workshopIdempotency.test.ts` | PASS 3/3 |
| `workshopOperateService.rpc.test.ts` | PASS 2/2 |
| `workshopOperateBatchTx.pg.test.ts` G4 (existente) | No re-ejecutado en esta sesión |

### Escenarios fase 6 (entorno aislado)

| # | Escenario | Estado |
|---|-----------|--------|
| 1–15 | Matriz manual (doble clic 12 ms, dos pestañas, timeout+retry, etc.) | **BLOCKED** — requiere `npm run test:integration:workshop-operate` + QA manual en isolated |

Documentar cada escenario en tabla ampliada al correr isolated.

---

## 6. Evidencia SQL (reconciliación)

Para una OS con doble POST sin idempotencia (histórico prod):

```sql
-- Un éxito: audit con action = 'REPARACIÓN COMPLETADA' (o etapa correspondiente)
-- Segundo intento: sin audit nuevo; series.current_status ya en destino
SELECT id, action, created_at, new_values->>'idempotency_key' AS idem
FROM erp_audit_logs
WHERE record_id IN (SELECT id::text FROM series WHERE service_order_id = :os_id)
  AND module = 'Taller'
ORDER BY created_at DESC
LIMIT 20;
```

Con idempotency activa, replays comparten `idempotency_key` en `new_values` y una fila en `workshop_operate_idempotency`.

---

## 7. Riesgos y rollback

| Riesgo | Mitigación |
|--------|------------|
| Clientes sin key | Solo UI TC-ERP actualizada; API 400 sin UUID |
| Lock olvidado en otro entrypoint | Flujo común unificado en `handleCompleteOperation` |
| Rollback | Revert commit `fix(workshop):…`; no hay migración nueva |

---

## 8. Dictamen

**PASS (despliegue condicionado)** — unit tests OK; integración PG y matriz fase 6 en isolated pendientes.

No push / deploy / migraciones prod sin autorización.
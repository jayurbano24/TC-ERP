# TC-ERP — CAC Regression Evidence (G7–G8)

**Estado:** Matriz definida — ejecución **pendiente** (fase implementación)  
**Entorno objetivo:** Supabase aislado + Vitest + `scripts/qa/classify-error-presentation-isolated.mts`

---

## Matriz G7 (obligatoria)

| ID | Escenario | Assert principal |
|----|-----------|------------------|
| CAC-01 | Clasificación completa exitosa | Guía CLASIFICADO, OS+series, eventos, 0 duplicados |
| CAC-02 | Rechazo total estructurado | JSON `rejected_all`, `errors[]`, sin OS/series/audit |
| CAC-03 | Clasificación parcial | `success_partial`, guía **no** CLASIFICADO (P0 policy) |
| CAC-04 | Duplicado mismo lote | `BATCH_DUPLICATE_*`, título «mismo lote», sin OS inventada |
| CAC-05 | S1 en OS activa | `ACTIVE_MAIN_SERIAL_RACE`, `active_os` visible |
| CAC-06 | S2–S4 partial match | `PARTIAL_SERIAL_MATCH` + slot |
| CAC-07 | Identity mismatch | `EQUIPMENT_IDENTITY_MISMATCH` |
| CAC-08 | Reintento tras éxito parcial | Sin OS duplicadas; reconcile |
| CAC-09 | Doble submit simultáneo | 1 OS; lock/race manejado |
| CAC-10 | Dos operadores misma guía | Conflicto legítimo o idempotencia |
| CAC-11 | Pérdida respuesta post-commit | Reconcile recupera; guía coherente |
| CAC-12 | Fallo upsert `reception_guides` | Inventario OK, guía pendiente + mensaje |
| CAC-13 | Error SQL writer | RAISE, rollback, sin OS |
| CAC-14 | Sin rol recepción | 403 / sin permiso |
| CAC-15 | Rechazo total sin mutaciones | Count OS/series/events = 0 |
| CAC-16 | Auditoría + domain_events | Solo tras write exitoso |
| CAC-17 | Frontend anterior | Payload legacy compatible |
| CAC-18 | Guía ya clasificada válida | Idempotente, no error |
| CAC-19 | Múltiples guías `completeCurrentGuides` | Independencia por guía |
| CAC-20 | Incidente ZTE / lote 70355409 | Fixture equivalente: RAISE→JSON + toast con Ref |

---

## G8 — Comandos de regresión (baseline)

Ejecutar tras implementación (registrar salida aquí):

```text
npx vitest run src/modules/sap-transfer/client/classifySkipErrorPresentation.test.ts
npx vitest run src/modules/recepcion/server/classifyEquipmentSharedSerial.integration.test.ts
npx tsx scripts/qa/classify-error-presentation-isolated.mts
# + nuevos *.cac-integrity*.test.ts
npm run test:unit -- (alcance CAC acotado)
npm run typecheck -- (diff paths CAC únicamente)
npm run build
```

**Fuera de alcance:** Workshop QC, Lab gate, KPI, Hardening 308–310.

---

## Evidencia (placeholder)

| Comando | Fecha | Resultado |
|---------|-------|-----------|
| — | — | Pendiente implementación |
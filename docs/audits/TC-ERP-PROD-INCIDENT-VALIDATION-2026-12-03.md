# TC-ERP — Validación incidentes producción (ref. deploy `d431495`)

**Fecha auditoría:** 2026-12-03 (America/Guatemala)  
**Rama de trabajo:** `audit/architecture-integrity-2026-10-29`  
**Producción reportada por operación:** `d43149507138047f77f77a45e3661643142ca5f1` (`fix(sap): cruce G985 resiliente…`)  
**HEAD de rama (post-auditoría):** `086c1a2` (`docs(audit): matriz cierre incidentes prod d431495`).

**Alcance:** Backoffice classify, duplicado PX, banner Consulta OS cascarón, Outbound material.  
**Regla:** No se declara cierre en **producción** sin evidencia de deploy + prueba operativa; solo QA aislado / unit tests salvo donde se indique lectura prod read-only.

---

## Resumen ejecutivo

| Pendiente | Estado | Entorno de evidencia |
|-----------|--------|----------------------|
| P1 Backoffice classify | **PASS (código)** — pendiente deploy prod | QA aislado + vitest + commit `620a6e9` |
| P2 Duplicado PX | **PASS (código)** — pendiente deploy prod | vitest 7 archivos / 21 tests; commit PX dedicado |
| P3 Banner Consulta OS sin series | **PASS (código)** — pendiente deploy prod | vitest + commit `d691273` |
| P4 Outbound material | **BLOCKED** | Falta evidencia de incidencia |

---

## P1 — Backoffice classify (`620a6e9`)

### Qué incluye el commit

- `src/modules/sap-transfer/client/classifySkipErrorPresentation.ts` — presentación desde `errors[]` del RPC.
- `classify-equipment-batch-merge.ts` / `runner.ts` — `errorTitle`, `description`, `diagnostic`, `correlationId`.
- `persistEquipmentOnComplete.ts` + `completeCurrentGuides.ts` — toast usa título/descripción del batch (no inventa OS sin `ACTIVE_OS_*` / evidencia en skip).
- `scripts/qa/classify-error-presentation-isolated.mts` — casos sintéticos con referencia `ZTEATV41201994574`.

### Criterios verificados (QA aislado)

| Caso | Título esperado | Ref. soporte |
|------|-----------------|--------------|
| `ACTIVE_MAIN_SERIAL_RACE` | Serie ya registrada en TC | `corr=… · código=… · serie=… · pos=S1 · OS=…` |
| `BATCH_DUPLICATE_MAIN` | Duplicado en el mismo lote | código + serie + pos |
| `PARTIAL_SERIAL_MATCH` | Conflicto identidad S1–S4 | OS activa solo con datos RPC |
| Sin `code` ni `error` | No se pudo clasificar (neutral) | sin texto «OS abierta» inventado |

**Comandos (2026-12-03):**

```text
npx vitest run src/modules/sap-transfer/client/classifySkipErrorPresentation.test.ts …
npx tsx scripts/qa/classify-error-presentation-isolated.mts  → PASS
```

### Caso ZTE prod read-only (`gpvocfptmsskgfpacadl`)

- `ZTEATV41201994574`: 0 filas en `series`, 0 OS por `main_serial`, `series_active_service_order` vacío.
- Captura prod (2026-12-03): toast **legacy** «ya tiene una orden de servicio abierta» **sin** `Ref. soporte` → coherente con deploy **`d431495`** (sin `620a6e9`).

### Pendiente producción

1. Deploy ≥ `620a6e9`.
2. Re-clasificar guía revisando S1–S4.
3. Si falla: Network → `POST /api/v1/backoffice/classify-equipment-batch` → `errors[0]` + toast con `Ref. soporte`.
4. Si éxito: filas en `series` + Consulta.

**No reimplementar** el fix si `620a6e9` ya está en la rama destino.

---

## P2 — Duplicado PX (commit dedicado)

### Comportamiento objetivo

- Preflight: título **«Duplicado en esta recepción»** + `formatPxPreflightDuplicateDescription` (serie, caja, slot S1–S4).
- API 409: `ScanPxEquipmentApiError` + `presentPxScanApiError` (`errorCode`, `requestId`).
- Prod `d431495`: solo «Duplicado en el mismo lote» genérico en `pxScanSubmit.ts`.

### Archivos del commit PX (alcance único)

- `src/modules/recepcion/application/px/pxReceptionSerialConflict.ts` (+ test)
- `src/modules/recepcion/application/px/pxScanErrorPresentation.ts` (+ test)
- `src/modules/recepcion/application/px/pxScanSubmit.ts`
- `src/modules/recepcion/application/px/pxScanSubmit.preflight.test.ts`
- `src/app/(erp)/recepcion/services/pxIncrementalApi.ts`
- `src/app/(erp)/recepcion/services/pxIncrementalApi.scan.test.ts`

### Evidencia QA

```text
npx vitest run (7 archivos PX/classify/consulta relacionados) → 21 passed
```

### Pendiente producción

Recepción PX con duplicado real → mensaje con serie + `caja` + posición.

---

## P3 — Consulta banner OS sin series (`d691273`)

### Comportamiento

- `searchSeriesDetailed` expone `shellServiceOrders` vía `pickServiceOrdersWithoutSeries`.
- Si 0 `series` pero hay OS cuyo `main_serial` / `os_label` coincide **y** esa OS no tiene filas en `series` → banner **«Orden encontrada sin series asociadas»**.
- Caso `ZTEATV41201994574` con 0 todo: sigue **«No se encontró…»** (correcto; no es cascarón engañoso para otra serie).

### Evidencia

- `src/lib/database/series.traceability-shell.test.ts` (2 tests).
- Commit `d691273781e96c33f13d6ecba9e1f25fc4342170`.

### Pendiente producción

Probar con OS real cascarón (existe OS, 0 `series`) vs OS con series (sin banner).

---

## P4 — Outbound «Material distinto al de la caja» — **BLOCKED**

### Regla (sin cambios en esta auditoría)

- `src/modules/despacho/outboundMaterialValuationPolicy.ts` + `coalesceMaterialLote` en `despacho/page.tsx`.
- IPTV: varios materiales; misma valoración (Valorado / No valorado).

### Datos faltantes (no inventar)

| Dato | Estado |
|------|--------|
| SN pistoleado | **Falta** en capturas/archivos del incidente |
| Material serie en toast | **Falta** |
| Material Outbound/caja en toast | **Falta** |
| `box_code` | **Falta** |

No hay texto «Material distinto al de la caja» en assets/transcript indexados para este incidente.

### SQL de conciliación (usar cuando existan datos)

```sql
-- Equipo + hermanas OS
SELECT s.serial_number, s.s2, s.s3, s.s4, s.material, s.valuation, s.sap_status,
       so.os_label, so.main_serial
FROM public.series s
LEFT JOIN public.service_orders so ON so.id = s.service_order_id
WHERE upper(trim(s.serial_number)) = upper(trim(:sn))
   OR s.service_order_id = (
     SELECT service_order_id FROM public.series
     WHERE upper(trim(serial_number)) = upper(trim(:sn)) LIMIT 1
   );

SELECT b.box_code, b.material, b.valuation
FROM public.boxes b WHERE b.box_code = :box_code;

SELECT serial_number, material, valoracion, lote, estado_sap
FROM public.sap_stock_inventory
WHERE upper(trim(serial_number)) = upper(trim(:sn));
```

---

## WIP no mezclado en commits de incidente

Quedan **sin commitear** (ajenos a este cierre): modificaciones en `docs/audits/TC-ERP-LAB-*`, `TC-ERP-REMEDIATION-PLAN.md`, `scripts/dev-isolated.ps1`, `scripts/qa/incident-classify-concurrent-isolated.mts`, `scripts/qa/incident-qa-catalog.ts`, y artefactos bajo `.tmp-*` / `.next-isolated/`.

---

## Paquete hacia producción (checklist operativo)

**Orden sugerido de deploy:** `620a6e9` + `d691273` + commit PX (SHA dedicado).

Tras deploy (no verificado en esta sesión en prod):

1. Classify ZTE — toast con `Ref. soporte` o OS creada.
2. PX duplicado — serie + caja + slot.
3. Consulta — cascarón vs OS con series.

**No desplegar Outbound** como incidente cerrado (BLOCKED).

---

## Commits de referencia

| SHA | Mensaje |
|-----|---------|
| `d431495` | Prod actual (baseline) |
| `620a6e9` | fix(backoffice): diagnostico classify CAC sin mensajes inventados |
| `d691273` | fix(consulta): OS cascaron sin series en trazabilidad |
| `0566a63` | fix(recepcion-px): duplicado en recepcion con caja y slot S1-S4 |
| *(docs)* | `docs/audits/TC-ERP-PROD-INCIDENT-VALIDATION-2026-12-03.md` (este archivo) |

---

## Consulta ZTE (contexto, ya validado en prod `d431495`)

`ZTEATV41201994574` → Consulta «No se encontró» es **PASS** en prod (coherente con BD).
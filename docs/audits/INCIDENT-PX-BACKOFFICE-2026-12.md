# Incidente Vercel — 1 dic 2026 (PX + Backoffice CAC)

**Referencia tráfico prod:** commit `31e5b402` (no es parche PX; fue export bodega).  
**Invocaciones ~5 800:** volumen **total del proyecto** en la ventana del incidente; atribución histórica por ruta en Vercel **pendiente**. Distinguir: *registros de log* (líneas repetidas) vs *solicitudes HTTP únicas* vs *invocaciones serverless*.

---

## Causa raíz (código)

| Síntoma | Causa en repo | Corrección |
| :--- | :--- | :--- |
| Ráfaga `GET …/px/prediagnostico` 200 | `PxBoxDetailView` relanzaba consulta en cada cambio de `equipmentIdsInBox` | `usePxBoxSavedPrediagFlags`: debounce **450 ms**, single-flight, refresco diferido, `boxScopeKey` + generación para ignorar respuestas tardías |
| 73 errores `emit_domain_event` | Posible overload `p_correlation_id` (text vs uuid) en PostgREST + auditoría CAC usando cliente browser en API | **299** firma única; `String(correlationId)`; `emitCacDomainEvent` → `emitDomainEventServer` en servidor |

---

## Comandos ejecutados (validación 1 dic 2026)

```powershell
# Destino aislado (pre-reset)
powershell -File scripts/assert-isolated-supabase-target.ps1 -Workdir supabase/isolated
# → Isolated target OK: tc-erp-isolated-verify / 54332, API 54331

# PX — tests automatizados
npx vitest run --project jsdom "src/app/(erp)/recepcion/hooks/usePxBoxSavedPrediagFlags.test.tsx"

# Migración 299 (intento)
npm run supabase:isolated:reset   # exit 1 — Docker no disponible en validador
# Log previo (.tmp-isolated-db-reset.log): reset OK hasta 298; 299 no constaba en ese corrido
```

---

## Matriz de pruebas

| Área | Prueba | Resultado |
| :--- | :--- | :--- |
| PX | `source=px_box_saved_flags` en URL | **PASS** (test + código) |
| PX | Escaneos rápidos (10 ids &lt; 520 ms) → ≤2 GET | **PASS** (1–2 llamadas en test) |
| PX | Sin paralelos misma caja (in-flight + needsRefresh) | **PASS** (revisión + test coalescencia) |
| PX | Cambio de caja con respuesta tardía | **PASS** (abort + generación + reset estado) |
| PX | Escenarios manuales (2 pestañas, UI) | **PENDIENTE** operador |
| DB | `supabase:isolated:reset` + migración **299** | **BLOQUEADO** — Docker Desktop no accesible (`dockerDesktopLinuxEngine`) |
| DB | Firma única PostgREST `emit_domain_event` | **BLOQUEADO** (depende 299 en DB) |
| CAC | Clasificación lote API + evento + reintento sin duplicar | **BLOQUEADO** (sin stack aislado) |
| CAC | Código `emitCacDomainEvent` / `p_correlation_id` text | **PASS** (revisión estática) |

**Candidato a despliegue app (Vercel):** **Sí, con reservas** — parches PX + emisión TS listos; validar en QA con Docker.  
**Candidato a despliegue migración 299 prod:** **No** — validación 299 **BLOQUEADA** en aislado; sin ejecución en producción.

---

## Pre-Diagnóstico PX — comportamiento esperado

- **Antes** (`31e5b402` / sin hook): ~1 GET por cambio de lista de equipos en caja.  
- **Después:** burst de N escaneos en &lt;450 ms → **1–2** GET (debounce + posible fetch inicial al estabilizar lote); `source=px_box_saved_flags` para filtrar en logs/Vercel.

---

## Clasificación + eventos — riesgo residual (fase posterior)

La RPC SQL `classify_equipment_batch_tx` puede **commitar** clasificación y emitir `equipment.classified` en la misma transacción SQL. Si la emisión falla, el lote **revierte** en SQL.  
La capa **TS** (`mapClassifyRpcPayload` → `auditClassifyBatchCompleted` / `emitCacDomainEvent`) corre **después** del RPC: un fallo ahí deja **clasificación persistida sin evento cliente/outbox vía TS** (hueco de trazabilidad). **Mitigación futura:** outbox/idempotencia en misma unidad de trabajo o reconciliación automática — **fuera de este commit**.

---

## Conciliación producción (solo lectura — NO ejecutar sin ventana)

Identificar OS/series clasificadas sin evento de dominio en ventana del incidente:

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

Firmas RPC (post-299):

```sql
SELECT proname, pg_get_function_identity_arguments(oid) AS args
FROM pg_proc
JOIN pg_namespace n ON n.oid = pronamespace
WHERE n.nspname = 'public' AND proname = 'emit_domain_event';
-- Esperado: una fila, 5.º arg text
```

---

## Pendientes producción

1. Aplicar **299** en ventana aprobada (tras `docker`/reset aislado verde).  
2. Conciliación SQL (arriba) antes de reprocesar eventos.  
3. Atribución PX en Vercel vía `source=px_box_saved_flags`.  
4. Alertas (fase 3): umbral ráfaga PX + fallos `emit_domain_event`.
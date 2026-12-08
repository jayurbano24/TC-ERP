-- 321 — count_workshop_os_all_tabs: un solo barrido GROUP BY en series (evita 6× COUNT DISTINCT secuenciales).

CREATE OR REPLACE FUNCTION public.count_workshop_os_all_tabs()
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH status_counts AS (
    SELECT
      s.current_status::text AS st,
      count(DISTINCT s.service_order_id) AS cnt
    FROM public.series s
    WHERE s.service_order_id IS NOT NULL
      AND s.current_status::text IN (
        'in_workshop',
        'in_qc',
        'waiting_parts',
        'in_validation',
        'ready_to_dispatch',
        'in_control_warehouse',
        'irreparable',
        'in_central_warehouse'
      )
    GROUP BY 1
  ),
  scraps_cnt AS (
    SELECT count(DISTINCT s.service_order_id) AS cnt
    FROM public.series s
    WHERE s.current_status::text = 'irreparable'
      AND s.service_order_id IS NOT NULL
      AND s.current_box_id IS NULL
      AND NOT public.series_os_has_scrap_box(s.service_order_id)
  ),
  listo_cnt AS (
    SELECT count(DISTINCT s.service_order_id)::integer AS cnt
    FROM public.series s
    WHERE s.current_status::text = 'in_central_warehouse'
      AND s.service_order_id IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM public.erp_audit_logs al
        WHERE al.record_id = s.id::text
          AND al.action IN (
            'INGRESO A TALLER',
            'DIAGNÓSTICO INICIAL COMPLETADO',
            'REPARACIÓN COMPLETADA',
            'REPARACIÓN L3 COMPLETADA',
            'CONTROL DE CALIDAD COMPLETADO',
            'REACONDICIONADO COMPLETADO',
            'TRASLADO MASIVO A TALLER'
          )
      )
  )
  SELECT jsonb_build_object(
    'diagnostico',     coalesce((SELECT cnt FROM status_counts WHERE st = 'in_workshop'), 0),
    'reparacion',      coalesce((SELECT cnt FROM status_counts WHERE st = 'in_qc'), 0),
    'esperando_partes',coalesce((SELECT cnt FROM status_counts WHERE st = 'waiting_parts'), 0),
    'qc',              coalesce((SELECT cnt FROM status_counts WHERE st = 'in_validation'), 0),
    'reacondicionado', coalesce((SELECT cnt FROM status_counts WHERE st = 'ready_to_dispatch'), 0),
    'l3',              coalesce((SELECT cnt FROM status_counts WHERE st = 'in_control_warehouse'), 0),
    'scraps',          coalesce((SELECT cnt FROM scraps_cnt), 0),
    'listo',           coalesce((SELECT cnt FROM listo_cnt), 0)
  );
$$;

REVOKE ALL ON FUNCTION public.count_workshop_os_all_tabs() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.count_workshop_os_all_tabs() TO authenticated, service_role;

COMMENT ON FUNCTION public.count_workshop_os_all_tabs() IS
  'Conteos OS por pestaña Taller (DEFINER). 321: un barrido GROUP BY + subconsultas scraps/listo.';

NOTIFY pgrst, 'reload schema';
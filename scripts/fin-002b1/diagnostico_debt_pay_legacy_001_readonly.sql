-- =============================================================================
-- DEBT-PAY-LEGACY-001 — Diagnóstico SOLO LECTURA
-- =============================================================================
-- Identifica socios e inquilinos con saldo_a_favor negativo y/o pagos anulados
-- que no tienen filas en public.detalle_pagos (típico de pagos migrados).
-- No realiza ninguna modificación.
-- =============================================================================

-- 1. Personas con saldo_a_favor negativo
SELECT
  'inquilino' AS tipo,
  i.id AS persona_id,
  btrim(concat_ws(' ', i.apellidos, i.nombres)) AS nombre,
  i.saldo_a_favor,
  COUNT(p.id) FILTER (WHERE p.deleted_at IS NOT NULL) AS pagos_anulados_total,
  COUNT(p.id) FILTER (
    WHERE p.deleted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp WHERE dp.pago_id = p.id)
  ) AS pagos_anulados_sin_detalle,
  COALESCE(SUM(p.monto_total) FILTER (
    WHERE p.deleted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp WHERE dp.pago_id = p.id)
  ), 0)::numeric(12,2) AS suma_anulados_sin_detalle
FROM public.inquilinos i
LEFT JOIN public.pagos p ON p.inquilino_id = i.id
WHERE i.deleted_at IS NULL
  AND (
    i.saldo_a_favor < 0
    OR EXISTS (
      SELECT 1 FROM public.pagos pa
      WHERE pa.inquilino_id = i.id
        AND pa.deleted_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp WHERE dp.pago_id = pa.id)
    )
  )
GROUP BY i.id, i.apellidos, i.nombres, i.saldo_a_favor

UNION ALL

SELECT
  'socio' AS tipo,
  s.id AS persona_id,
  btrim(concat_ws(' ', s.apellidos, s.nombres)) AS nombre,
  s.saldo_a_favor,
  COUNT(p.id) FILTER (WHERE p.deleted_at IS NOT NULL) AS pagos_anulados_total,
  COUNT(p.id) FILTER (
    WHERE p.deleted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp WHERE dp.pago_id = p.id)
  ) AS pagos_anulados_sin_detalle,
  COALESCE(SUM(p.monto_total) FILTER (
    WHERE p.deleted_at IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp WHERE dp.pago_id = p.id)
  ), 0)::numeric(12,2) AS suma_anulados_sin_detalle
FROM public.socios s
LEFT JOIN public.pagos p ON p.socio_id = s.id
WHERE s.deleted_at IS NULL
  AND (
    s.saldo_a_favor < 0
    OR EXISTS (
      SELECT 1 FROM public.pagos pa
      WHERE pa.socio_id = s.id
        AND pa.deleted_at IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM public.detalle_pagos dp WHERE dp.pago_id = pa.id)
    )
  )
GROUP BY s.id, s.apellidos, s.nombres, s.saldo_a_favor
ORDER BY saldo_a_favor ASC, suma_anulados_sin_detalle DESC;

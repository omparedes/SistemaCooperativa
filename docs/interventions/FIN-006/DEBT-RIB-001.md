# Deuda Técnica Independiente — `DEBT-RIB-001` (Hallazgo H-02)

> **Estado:** Registrada fuera del alcance de `FIN-006.R1–R4`. No se modificó `public.generar_codigo_transaccion()` (`00102`) ni se reinició `public.seq_codigo_transaccion`.

## 1. Defecto Reproducido

En `supabase/migrations/00102_fin001b_fecha_lima_rib.sql`:

```sql
RETURN 'RIB-' || to_char(now() AT TIME ZONE 'America/Lima', 'YYYYMMDD') || '-' ||
       lpad(nextval('public.seq_codigo_transaccion')::text, 6, '0');
```

En PostgreSQL, `lpad(string, 6, '0')` **trunca por la derecha** cuando `length(string) > 6`.  
Reproducido en PostgreSQL 17 aislado durante `AUD-FIN-006`:
- `lpad('1000000', 6, '0')` → `'100000'`.
- Con `seq_codigo_transaccion = 999999`, el siguiente pago genera `RIB-YYYYMMDD-100000` provocando **`23505` (`pagos_codigo_transaccion_key`)**.

## 2. Umbral de Agotamiento y Riesgo

- **Último correlativo histórico observado (FIN-005):** `8 238`.
- **Margen disponible antes del umbral:** `991 761` emisiones (`1 000 000 - 8 238 - 1`).
- **Riesgo:** Colisión `UNIQUE` e interrupción de cobros si se alcanza `seq = 1 000 000` sin ampliación previa. No es un riesgo inmediato para la transición 2027.

## 3. Dependencias Afectadas

- `00108` (`fin002b_privado.fuentes`) y `00109` (`fin003a2_privado.filas`/`pago`): solo exigen prefijo `RIB-` (no dependen de ancho fijo de 6 dígitos).
- Frontend Angular: trata `codigo_transaccion` como cadena opaca sin parseo posicional.

## 4. Propuesta Futura de Ampliación Segura

En una migración futura dedicada (previa aprobación y pruebas aisladas):

```sql
v_seq := nextval('public.seq_codigo_transaccion')::text;
RETURN 'RIB-' || to_char(now() AT TIME ZONE 'America/Lima', 'YYYYMMDD') || '-' ||
       CASE WHEN length(v_seq) >= 6 THEN v_seq ELSE lpad(v_seq, 6, '0') END;
```

No reinicia secuencias, preserva el prefijo `RIB-` y elimina el truncamiento.

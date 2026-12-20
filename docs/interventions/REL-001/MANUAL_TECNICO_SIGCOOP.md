# Manual Técnico — SIGCOOP v2.6.0

## 1. Arquitectura tecnológica

- **Frontend:** Angular `22.3.0` Standalone Components, `ChangeDetectionStrategy.Eager`, Signals, Tailwind CSS v4, TypeScript `6.0.3`, Zone.js `~0.15.0`.
- **Backend / Base de datos:** Supabase / PostgreSQL `17` (RLS, funciones `SECURITY DEFINER`, PostgREST `v16.6`, GoTrue Auth).
- **Documentos y gráficos:** `pdfmake` (`0.3.7`), `xlsx` (`0.18.5`), `apexcharts` (`5.3.2`) / `ng-apexcharts` (`2.1.0`).
- **Hosting y dominios (`OBS-REL-02`):**
  - **Producción primaria:** `https://sistema.mercadoprimerodemayo.com` (Cloudflare Pages, Build System v3, `NODE_VERSION=22.23.4`).
  - **Demo comercial pública (no productiva):** `sigcoop-demo.pages.dev`.
  - **Cabeceras de seguridad:** `public/_headers` (`X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Permissions-Policy`).

## 2. Esquemas de base de datos y módulos

| Esquema | Propósito | Estado en línea base `3f6971d` |
|---|---|---|
| `public` | 41 tablas operativas (socios, inquilinos, puestos, pagos, obligaciones, bancos, etc.) | Activo |
| `fin002b_privado` | Control de módulos financieros base | Activo |
| `fin003a2_privado` | Conciliación e histórico operativo | Activo |
| `fin004_privado` | Tesorería y control financiero | Activo |
| `fin0041_privado` | Integración de tesorería | `INSTALADO` (7 triggers deshabilitados) |
| `fin005_privado` | Fondo Santa Rosa | Consulta administrativa (`habilitado = false`) |
| `fin006_privado` | Numeración documental por ejercicio/serie (`00113`) | Instalación pasiva (`habilitado = false`) |

## 3. Modelo de tres niveles de identificación (`FIN-006`)

1. **Identidad técnica:** `public.pagos.id` (`pagos_id_seq`).
2. **Identificador financiero interno:** Código `RIB-` único e inmutable (`seq_codigo_transaccion`).
3. **Identificador documental visible:** Ejercicio + serie + correlativo configurable (`fin006_privado.documentos_emitidos`), separado de la identidad técnica.

### Propiedades clave de `00113`
- **Validación preventiva y reserva atómica (`reservar_correlativo_pago`):** Los rechazos documentales previsibles (falta de cobertura, retrofechado sin cobertura, agotamiento de ancho) ocurren **antes** de consumir `pagos_id_seq` o `seq_codigo_transaccion` (delta `0`).
- **Serialización y bloqueos:** Advisory lock global + bloqueo de configuración/contador para evitar carreras, duplicados e interbloqueos.
- **Política de rectificación:** Únicamente `CONSERVAR_VINCULO` está implementada y permitida; `REQUIERE_REEMPLAZO_EXPRESO` se rechaza en servidor.
- **Vigencia y cobertura:** Validada en zona horaria `America/Lima`. Sin activación automática al llegar la fecha.

## 4. Estrategia de respaldo y recuperación (`OBS-REL-03`)

El respaldo `prod_pre_00113.dump` (`7,957,944` bytes, SHA-256 `34a6f67faaa80a0ec73743df4881c24ec1640703597ddab9a6c2c40f9970cb0a`) fue generado con `--no-owner --no-privileges` cubriendo los **6 esquemas de aplicación** (`public`, `fin002b_privado`, `fin003a2_privado`, `fin004_privado`, `fin0041_privado`, `fin005_privado`).

**Limitaciones y DR integral:**
- **Excluye:** `auth.*` (usuarios/sesiones), `storage.*`, roles/permisos de plataforma Supabase, secretos y configuración Cloudflare.
- **Recuperación recomendada ante desastre total:**
  1. Restaurar plataforma base (proyecto Supabase + migraciones `00001`–`00113` o snapshot completo de plataforma).
  2. Restaurar los 6 esquemas de aplicación desde respaldo verificado (creando stubs `auth.users(id)` solo en ensayos aislados).
  3. Reaplicar permisos/RLS y validar 68/68 huellas + secuencias (`pagos_id_seq`, `seq_codigo_transaccion`).
  4. Verificar despliegue exacto de Cloudflare Pages y cabeceras HTTP.

## 5. Contingencias de `FIN-006`

- **Suspensión funcional (sin borrar datos):** `supabase/rollback/00113_rollback.sql` establece `habilitado = false` conservando documentos emitidos y contadores.
- **Reactivación controlada:** `supabase/rollback/00113_reactivar.sql` valida vigencia y cobertura antes de habilitar nuevamente.
- **Reversión de frontend:** Rollback del despliegue en Cloudflare Pages al build previo sin alterar la base de datos.

## 6. Deuda técnica conocida

- **`DEBT-RIB-001`:** Límite de 6 dígitos (`lpad`) en el generador legado `RIB-`. Documentado y diferido; no modificar sin intervención dedicada.
- **Advertencias `pdfmake` CommonJS:** 2 advertencias informativas de optimización de terceros en `ng build` (ver `INFORME_ADVERTENCIAS_BUILD.md`).

# Plan de Liberación Final — SIGCOOP v2.6.0 (`REL-001`)

> **Importante:** Este plan es **únicamente documental**. No autoriza `git push`, modificación de `main`, tags remotos ni despliegue en Cloudflare Pages.

## 1. Alcance de la liberación `v2.6.0`

- **Tipo:** Liberación de consolidación frontend + documentación (sin nuevas migraciones SQL; producción ya tiene `00113` instalada en modo pasivo).
- **Línea base productiva:** `3f6971dca6796efd9f639315deb4b31967dfc255`.
- **Candidato:** rama `codex/rel-001-consolidacion-v2.6.0` (ver `INFORME_REL-001.md` para el SHA exacto).
- **Cambios de código respecto de `3f6971d`:** limpieza de 3 advertencias `NG8113` (`NgClass`), sincronización de versión `2.6.0`, actualización de metadatos de arquitectura (`Angular 22 / PostgreSQL 17`), `CHANGELOG.md` y documentación consolidada en `docs/interventions/REL-001/`.

## 2. Preflight obligatorio

1. Confirmar aprobación de auditoría independiente `AUD-REL-001` sobre el SHA candidato exacto.
2. Verificar árbol limpio y fast-forward posible desde `main` (`3f6971d`).
3. Confirmar que el despliegue previo de Cloudflare Pages (`main-BJHLKRYZ.js`) está identificado para reversión inmediata.
4. Confirmar que **no** hay migraciones pendientes (`00113` ya aplicada).

## 3. Ejecución controlada

1. Actualizar `main` por fast-forward al SHA aprobado de `REL-001`.
2. Crear tag anotado `v2.6.0` únicamente tras autorización expresa de publicación.
3. Verificar compilación y despliegue automático en Cloudflare Pages (Build System v3, `NODE_VERSION=22.23.4`).
4. Confirmar HTTP `200` y nuevo bundle en `https://sistema.mercadoprimerodemayo.com`.
5. Confirmar rechazo de RPC anónimas (`401`) y cabeceras HTTP de seguridad.

## 4. Validación post-despliegue y reversión

1. Ejecutar [CHECKLIST_VALIDACION_OPERADOR.md](CHECKLIST_VALIDACION_OPERADOR.md) con operador autorizado.
2. Confirmar que `FIN-004.1` (`INSTALADO`, 7 triggers deshabilitados), `FIN-005` (`false`) y `FIN-006` (`false`) permanecen sin cambios.
3. Confirmar que Caja continúa emitiendo `RIB-`.
4. **Criterio de reversión:** ante cualquier error de carga, fallo de sesión o regresión visual en producción, revertir el despliegue en Cloudflare Pages al build previo (`main-BJHLKRYZ.js`). No se requiere reversión de base de datos porque `v2.6.0` no modifica el esquema SQL.

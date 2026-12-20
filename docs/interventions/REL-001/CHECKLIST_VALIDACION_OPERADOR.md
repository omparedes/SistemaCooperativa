# Checklist de Validación Visual Autenticada del Operador (`OBS-REL-01`)

> **Instrucciones:** Ejecutar únicamente con usuarios autorizados existentes en el entorno productivo o staging aprobado. **No** crear usuarios temporales ni modificar roles en producción. **No** registrar cobros ficticios, anulaciones ni transferencias en producción.

## Datos de ejecución

- Fecha / Hora (`America/Lima`): `____/____/2026  ____:____`
- Versión / Bundle observado: `v2.6.0` (cuando sea liberado) / `______________`
- Dominio verificado: `https://sistema.mercadoprimerodemayo.com`
- Operador responsable: `_________________________`

## 1. Acceso y seguridad por perfil

| # | Perfil | Comprobación | Resultado | Observaciones |
|---|---|---|---|---|
| 1 | Anónimo | Al abrir `/`, redirige a `/login`. | [ ] OK / [ ] NO | |
| 2 | Anónimo | `/consultas` carga como único portal público. | [ ] OK / [ ] NO | |
| 3 | Administrador | Inicia sesión y visualiza menú completo. | [ ] OK / [ ] NO | |
| 4 | Caja | Inicia sesión y accede a `/pagos/registrar`, `/pagos/recaudacion-diaria`, `/reportes/arqueo-diario`. | [ ] OK / [ ] NO | |
| 5 | Caja | No accede a `/configuracion/numeracion`, `/admin/usuarios` ni `/auditoria`. | [ ] OK / [ ] NO | |
| 6 | Asistente | Accede únicamente a vistas permitidas para su rol. | [ ] OK / [ ] NO | |
| 7 | Inactivo | Inicio de sesión rechazado o bloqueado por guardia de sesión. | [ ] OK / [ ] NO | |

## 2. Validación no destructiva de módulos (Administrador)

| # | Ruta | Comprobación | Resultado | Observaciones |
|---|---|---|---|---|
| 8 | `/` | Dashboard carga sin errores de consola. | [ ] OK / [ ] NO | |
| 9 | `/socios`, `/espacios`, `/giros` | Listados y fichas cargan correctamente. | [ ] OK / [ ] NO | |
| 10 | `/cuenta-corriente`, `/recaudacion` | Consultas de deuda y tarjeta consistentes. | [ ] OK / [ ] NO | |
| 11 | `/pagos/gestion-recibos` | Búsqueda de recibo histórico muestra código `RIB-` vigente. | [ ] OK / [ ] NO | |
| 12 | `/pagos/fondo-santa-rosa` | Muestra estado de consulta; escrituras suspendidas. | [ ] OK / [ ] NO | |
| 13 | `/configuracion/numeracion` | Muestra `FIN-006` **DESHABILITADO**; no activar accidentalmente. | [ ] OK / [ ] NO | |
| 14 | `/reportes` y `/reportes/contable` | Gráficos ApexCharts y exportación Excel/PDF disponibles. | [ ] OK / [ ] NO | |
| 15 | `/reportes/arqueo-diario` | Vista de 3 bloques (Efectivo, Tarjeta, Depósitos) sin anulados. | [ ] OK / [ ] NO | |
| 16 | `/documentacion/novedades` | Muestra arquitectura `Angular 22 / PostgreSQL 17` y versión correcta. | [ ] OK / [ ] NO | |
| 17 | Impresión (solo reimpresión de recibo existente) | Previsualización A4 y 80 mm legible y coincidente con datos en pantalla. | [ ] OK / [ ] NO | |

## 3. Firma de conformidad del operador

- Resultado global: [ ] CONFORME  [ ] CON OBSERVACIONES  [ ] NO CONFORME
- Firma / Visto bueno: `_________________________`

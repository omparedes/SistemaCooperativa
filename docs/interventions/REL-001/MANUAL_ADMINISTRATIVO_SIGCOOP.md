# Manual Administrativo — SIGCOOP v2.6.0

## 1. Perfiles y control de acceso

Las rutas administrativas están protegidas en frontend (`adminGuard` / `capacidadGuard`) y en base de datos mediante RLS y funciones `SECURITY DEFINER`:

| Perfil | Alcance principal |
|---|---|
| **Administrador** | Acceso total: socios, inquilinos, tarifas, facturación, configuración, auditoría, usuarios y numeración documental. |
| **Caja** | Operación de ventanilla, cobros, recibos, recaudación, arqueo y consulta de cuenta corriente/reportes autorizados. |
| **Asistente** | Consultas operativas y apoyo administrativo según permisos asignados. |
| **Inactivo / Anónimo** | Acceso denegado a rutas internas y RPCs protegidas (`401`). El único portal público sin autenticación es `/consultas`. |

## 2. Módulos exclusivos de Administración

- **Socios e Inquilinos:** `/socios/nuevo`, `/socios/editar/:id`, `/inquilinos/nuevo`, `/inquilinos/editar/:id`.
- **Tarifas y Recibos:** `/configuracion/tarifas`, `/configuracion/recibos`.
- **Numeración Documental (`FIN-006`):** `/configuracion/numeracion` — actualmente **deshabilitada por defecto**. Permite consultar ejercicios, series, vista previa sin consumir correlativos y el estado efectivo de la capacidad.
- **Facturación mensual:** `/facturacion/luz`, `/facturacion/agua`, `/facturacion/cargos-extraordinarios`, `/facturacion/medidores`, `/facturacion/cargos-fijos`, `/facturacion/alquiler-almacenes`.
- **Auditoría:** `/auditoria` — traza narrativa inmutable de cambios financieros, beneficios, tarjeta y configuración.
- **Gestión de usuarios:** `/admin/usuarios`.

## 3. Fondo Santa Rosa (`FIN-005`) y Bóveda

- **`/pagos/fondo-santa-rosa`:** Disponible únicamente en modo consulta administrativa con escrituras financieras suspendidas hasta decisión directiva.
- **`/pagos/boveda`:** Protegido por `capacidadGuard('boveda')`.

## 4. Central de Reportes y Conciliación

- **Central de Reportes (`/reportes`):** Evolución y comparativa con ApexCharts, exportación Excel (4 hojas) y PDF institucional A4.
- **Reporte Contable (`/reportes/contable`):** Conciliación de ingresos con Excel de 9 hojas (`00_RESUMEN` a `08_DOCUMENTOS_PENDIENTES`) y restricción de DNI para `Administrador` y `Caja`.
- **Estados de Cuenta, Movimientos Bancarios, Dietas y Provisión Social:** Disponibles en `/reportes/*`.

## 5. Reglas de gobierno para la activación futura de `FIN-006`

1. No activar `FIN-006` sin aprobar formalmente el [Acta de Decisiones Administrativas 2027](ACTA_DECISIONES_ADMINISTRATIVAS_2027.md).
2. La instalación de `00113` **no** habilita la emisión documental.
3. El servidor impide habilitar `FIN-006` antes de `vigencia_desde`, sin cobertura activa o con políticas no soportadas (`REQUIERE_REEMPLAZO_EXPRESO`).
4. Las configuraciones activas son versionadas e impiden reducir correlativos ya utilizados.
5. Para suspender de emergencia la numeración nueva sin borrar documentos históricos, aplicar el procedimiento controlado de suspensión (`habilitado = false` / `00113_rollback.sql`).

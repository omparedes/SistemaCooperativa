/**
 * Configuración canónica de versionado y metadatos del ERP.
 * Fuente única de la verdad (Single Source of Truth) para la aplicación.
 */

export interface ReleaseNote {
  version: string;
  fecha: string;
  titulo: string;
  tipo: 'Mayor' | 'Menor' | 'Parche';
  resumenAdministrativo: string[];
  detallesTecnicos: {
    categoria: string;
    items: string[];
  }[];
  commits?: string[];
  migraciones?: string[];
}

export interface AppVersionMetadata {
  versionActual: string;
  fechaActualizacion: string;
  ambiente: 'Producción' | 'Desarrollo';
  arquitectura: string;
  historial: ReleaseNote[];
}

export const APP_VERSION_DATA: AppVersionMetadata = {
  versionActual: '2.6.3',
  fechaActualizacion: 'Diciembre 2026',
  ambiente: 'Producción',
  arquitectura: 'Angular 22 Standalone · Supabase PostgreSQL 17 · Tailwind CSS v4',
  historial: [
    {
      version: '2.6.3',
      fecha: '21/12/2026',
      titulo: 'FIN-002B.1: Historial unificado de socios e inquilinos',
      tipo: 'Parche',
      resumenAdministrativo: [
        'Historial paginado de pagos ERP y registros documentales en Padrón y Gestión Financiera.',
        'Filtros por origen, navegación al recibo histórico exacto y copias documentales con marca de agua.',
      ],
      detallesTecnicos: [{
        categoria: 'FIN-002B.1',
        items: [
          'Control del contexto de identidad y de operaciones pendientes al cambiar de ficha.',
          'RPC de consulta public.rpc_historial_unificado_persona sin una nueva migración numerada.',
        ],
      }],
      commits: ['53590d2'],
      migraciones: [],
    },
    {
      version: '2.6.2',
      fecha: '20/12/2026',
      titulo: 'Candidato UX-002 (Pendiente de liberación): Simplificación operativa y ergonomía de recibos históricos 2026',
      tipo: 'Parche',
      resumenAdministrativo: [
        'Corrección prioritaria de la ventana modal de revisión histórica: ahora se muestra completa sobre el encabezado principal, con bordes redondeados visibles, encabezado fijo, contenido central desplazable y pie fijo con los botones de confirmación siempre accesibles.',
        'Revisión rápida simplificada a dos opciones principales equilibradas: Ingreso faltante ("El recibo físico corresponde a un pago que no está registrado en el ERP.") y Conciliar con pago existente ("El recibo físico corresponde a un pago ya registrado en el ERP."), conservando Observado, Pendiente de revisión y Anulado como opciones secundarias.',
        'La opción Cubierto por saldo inicial o apertura se oculta del flujo operativo habitual sin eliminar datos ni contratos históricos; los registros previamente clasificados así se muestran claramente sin reclasificarlos automáticamente.',
        'Registro simplificado de talonarios físicos en 5 campos principales (Mes, Año, Tipo, Primer número y Último número) con resumen automático, cálculo de capacidad teórica del rango y sección colapsable "Configuración avanzada" para casos excepcionales.',
        'Organización mensual en Búsqueda y Revisión (Año, Mes, Tipo de pagador, Talonario) y reorganización del Panel de Avance orientado al seguimiento, con botones "+ Nuevo talonario" y "Configurar meta" en ventanas adaptadas a la pantalla.',
        'Los recibos físicos históricos continúan siendo un registro documental independiente: no crean pagos ERP automáticamente ni alteran saldos, caja diaria ni el correlativo RIB-. Permanecen abiertos H-06, DEBT-PAY-001, DEBT-RIB-001, HALL-UX-08, DA-01..DA-10 y ACT-FIN-006.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Frontend (Angular 22.3.0 · 100% sin cambios SQL)',
          items: [
            'Overlay de modales en z-[100000] (sobre app-header z-99999) con estructura flex de 3 regiones (encabezado fijo, cuerpo scrollable, pie fijo).',
            'Nuevo helper puro recibos-historicos-talonarios.helper.ts con generación determinística de códigos (evitando colisiones -2/-3), preservación de ceros iniciales en presentación y detección temprana de solapamientos.',
            'Compatibilidad total con talonarios existentes (p.ej. SOC-ENERO): edición conserva código, serie, ámbito y fechas almacenadas.',
            'Sin cambios en supabase/, sin migración 00114 y sin modificaciones en FIN-004.1, FIN-005 ni FIN-006.'
          ]
        }
      ],
      commits: [],
      migraciones: []
    },
    {
      version: '2.6.1',
      fecha: '20/12/2026',
      titulo: 'Candidato UX-001.R1 (Pendiente de liberación): Revisión rápida de recibos históricos FIN-002A',
      tipo: 'Parche',
      resumenAdministrativo: [
        'Revisión rápida mediante opciones comprensibles (Ingreso faltante, Conciliar con pago existente, Cubierto por saldo inicial o apertura) y verificaciones humanas contextuales que nunca se premarcan.',
        'Generación automática de evidencia y motivo a partir de los datos reales del recibo y las verificaciones confirmadas manualmente.',
        'Errores de validación y rechazos del servidor ahora se muestran claramente dentro del modal sin cerrar la ventana ni perder los datos ingresados.',
        'Conciliación asistida con selección directa de candidatos ERP y opción secundaria colapsable para ingresar un ID manual cuando el pago está fuera de la ventana de búsqueda.',
        'Continuidad operativa con Confirmar y siguiente pendiente conservando filtros de búsqueda e indicadores de avance por página.',
        'Recuperación segura ante pérdida de conexión: bloqueo de reenvío ciego, verificación inequívoca del historial y opción Salir sin reenviar con marca local preventiva.',
        'Los recibos físicos históricos continúan siendo un registro documental independiente: no generan automáticamente nuevos pagos ERP ni alteran saldos, caja diaria ni correlativo RIB.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Frontend (Angular 22.3.0 · 100% sin cambios SQL)',
          items: [
            'Helper puro recibos-historicos-revision.helper.ts con validación estricta, generación determinística y atribución inequívoca en evaluarPersistenciaRevision().',
            'Protección con tokens monotónicos contra respuestas asíncronas obsoletas en detalle, candidatos ERP y verificación posterior.',
            'Accesibilidad del modal: foco inicial, focus trap (Tab/Shift+Tab), retorno de foco al invocador, Escape seguro y prevención de Ctrl+Enter repetido.',
            'Sin cambios en supabase/, sin migración 00114 y sin modificaciones en FIN-004.1, FIN-005 ni FIN-006. H-06, DEBT-PAY-001 y DEBT-RIB-001 permanecen abiertos.'
          ]
        }
      ],
      commits: ['08eb3a3'],
      migraciones: []
    },
    {
      version: '2.6.0',
      fecha: '20/12/2026',
      titulo: 'Consolidación REL-001 (Candidato pendiente de liberación): FIN-001 a FIN-006 y limpieza H-07',
      tipo: 'Menor',
      resumenAdministrativo: [
        'Candidato de consolidación técnica REL-001 (no publicado aún en producción) que agrupa la modernización a Angular 22 / PostgreSQL 17 y los módulos financieros FIN-001 a FIN-006.',
        'La capacidad de numeración documental por ejercicio 2027 (FIN-006), el Fondo Santa Rosa (FIN-005) y la integración de tesorería (FIN-004.1) permanecen instalados en modo pasivo y deshabilitados por defecto.',
        'La numeración operativa vigente continúa siendo el formato legado RIB-.',
        'Limpieza de advertencias de compilación Angular (H-07) sin alterar flujos financieros ni reglas contables.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Base de Datos (Supabase / PostgreSQL 17)',
          items: [
            'Migraciones 00101–00113 aplicadas en línea base productiva (00113 en instalación pasiva, FIN-006 deshabilitado por defecto).',
            'FIN-004.1 en fase INSTALADO con 7 disparadores de integración deshabilitados; FIN-005 con escrituras suspendidas.',
            'Sin modificaciones a migraciones publicadas (00001–00113) durante REL-001.'
          ]
        },
        {
          categoria: 'Frontend (Angular 22.3.0 & Limpieza H-07)',
          items: [
            'Actualización de metadatos de arquitectura a Angular 22 Standalone · Supabase PostgreSQL 17 · Tailwind CSS v4.',
            'Retiro de importaciones NgClass no utilizadas en beneficios-reporte, transferir-puesto-dialog y asignar-almacen-dialog (advertencias NG8113).'
          ]
        }
      ],
      commits: ['3f6971d'],
      migraciones: ['00113_fin006_numeracion_documental.sql']
    },
    {
      version: '2.5.0',
      fecha: '02/11/2026',
      titulo: 'Auditoría, Dietas/Provisión, Arqueo Matriz y Saldo a Favor',
      tipo: 'Menor',
      resumenAdministrativo: [
        'Edición y eliminación de Dietas y Provisión Social directamente desde el perfil del socio (exclusivo para Administrador) con registro inmutable en auditoría.',
        'Pagos cancelados 100% con saldo a favor acumulado en tarjeta (efectivo S/ 0.00), emitiendo comprobante oficial sin distorsionar la recaudación de la caja física del día.',
        'Reorganización integral del Arqueo de Caja Diario en 3 bloques independientes (Efectivo, Tarjeta y Depósitos Bancarios) con matriz consolidada, subtotales y exclusión total de comprobantes anulados tanto en vista web como en PDF a 2 niveles.',
        'Protección de datos personales en el repositorio del proyecto e institucionalización del sistema de versiones y novedades.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Base de Datos (Supabase / PostgreSQL)',
          items: [
            'Migración 00098: Columnas updated_at y updated_by en beneficios_socios, políticas RLS restrictivas a rol Administrador, RPCs transaccionales rpc_editar_beneficio_socio y rpc_eliminar_beneficio_socio con bloqueo FOR UPDATE y trigger trg_audit_beneficios_socios.',
            'Migración 00097: Habilitación de pagos con monto_total = 0 y p_monto_recibido = 0 en rpc_registrar_pago_completo, impidiendo ingresos fantasma en caja.',
            'Soporte de auditoría narrativa en rpc_auditoria_timeline para beneficios_socios.'
          ]
        },
        {
          categoria: 'Frontend (Angular 20 & Servicios)',
          items: [
            'Componente socio-detail.component.ts: Modales reactivos de edición y confirmación de baja lógica gobernados por Signals.',
            'Componente arqueo-caja.component.ts: Rediseño de matriz consolidada y filtrado estricto de registros con deleted_at IS NOT NULL.',
            'Servicio pdf-generator.service.ts: Impresión de tickets térmicos con desglose de saldo aplicado y arqueo diario en dos niveles (resumen gerencial y detalle transaccional).'
          ]
        }
      ],
      commits: ['1eec4fe', 'd2385b1', 'ede8fff'],
      migraciones: ['00097_pagos_saldo_a_favor_cero_efectivo.sql', '00098_beneficios_edicion_eliminacion_auditoria.sql']
    },
    {
      version: '2.4.0',
      fecha: '14/10/2026',
      titulo: 'Gestión de Ingresos Internos (Caja Rápida) y Cobranza a Inquilinos',
      tipo: 'Menor',
      resumenAdministrativo: [
        'Módulo de Gestión de Ingresos Internos para registrar y auditar recaudaciones diarias de servicios sin recibo oficial (baños públicos, parqueo, servicios varios) con trazabilidad de anulaciones.',
        'Habilitación completa de ventanilla de cobro y emisión de recibos oficiales para inquilinos que arriendan almacenes o mantienen deudas directas.',
        'Corrección de la asociación de cargos mensuales en cuenta corriente para inquilinos sin puesto comercial asignado.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Base de Datos y Procedimientos',
          items: [
            'Migración 00096: Tabla public.ingresos_internos con control transaccional, RPC rpc_anular_ingreso_interno y trigger a public.audit_logs.',
            'Adecuación de rpc_registrar_pago_completo para admitir pagos asociados a inquilino_id con socio_id nulo.'
          ]
        },
        {
          categoria: 'Frontend',
          items: [
            'Módulo pages/cuenta-corriente/gestion-ingresos con modales de registro, detalle y anulación con motivo obligatorio.',
            'Desacoplamiento de puesto_id obligatorio en pago-wizard.component.ts e inquilino-detail.component.ts.'
          ]
        }
      ],
      commits: ['4c5d302', '5e60904', 'b11b3ea'],
      migraciones: ['00096_gestion_ingresos_seguridad_auditoria.sql']
    },
    {
      version: '2.3.0',
      fecha: '08/10/2026',
      titulo: 'Tesorería Bancaria y Estados de Cuenta Consolidados',
      tipo: 'Menor',
      resumenAdministrativo: [
        'Módulo de Movimientos Bancarios para registro, edición y anulación de ingresos y egresos en cuentas bancarias con recálculo atómico de saldos y reporte PDF.',
        'Módulo gerencial de Estados de Cuenta y Resumen Consolidado de Deudas por puesto y socio, con filtros por sector y exportación a PDF y Excel multi-hoja.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Base de Datos y Procedimientos',
          items: [
            'Migración 00094: Trigger tg_actualizar_saldo_banco() en public.movimientos_bancarios para actualización atómica y segura de saldos.',
            'Migración 00095: Procedimiento almacenado rpc_reporte_estados_cuenta para consolidación de deudas por pagador.'
          ]
        },
        {
          categoria: 'Frontend y Reportes',
          items: [
            'Componente pages/bancos/bancos.component.ts con soporte Realtime de saldos bancarios.',
            'Componente pages/reportes/estados-cuenta-reporte.component.ts y servicio excel-export.service.ts con import() dinámico de SheetJS.'
          ]
        }
      ],
      commits: ['c4410fd', '1bbb067'],
      migraciones: ['00094_movimientos_bancarios_crud_y_reporte.sql', '00095_reporte_estados_cuenta.sql']
    },
    {
      version: '2.2.0',
      fecha: '09/07/2026',
      titulo: 'Padrón de Asambleas, Central de Reportes v2 y Portal Móvil',
      tipo: 'Menor',
      resumenAdministrativo: [
        'Módulo de Padrón Electoral para Asambleas Generales con control de socios hábiles y morosos.',
        'Central de Reportes v2 con visualización rápida de recaudación y desglose hasta nivel de recibo.',
        'Optimización visual responsive para celulares y tabletas en el portal público de consultas.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Base de Datos y RPCs',
          items: [
            'Migraciones 00084 y 00085: RPC rpc_reportes_drilldown con agregación server-side que elimina el límite de 1000 filas de PostgREST.',
            'Migraciones 00087 y 00088: RPC rpc_padron_electoral para verificación de socios hábiles en asambleas.'
          ]
        },
        {
          categoria: 'Frontend',
          items: [
            'Componente pages/asambleas/asambleas.component.ts y exportación de padrones electorales.',
            'Reestructuración responsiva en pages/consultas/consultas.component.ts para dispositivos móviles.'
          ]
        }
      ],
      commits: ['a01e083', 'ea297f5', 'feff237'],
      migraciones: ['00085_rpc_reportes_drilldown.sql', '00088_rpc_padron_electoral.sql']
    },
    {
      version: '2.1.0',
      fecha: '10/06/2026',
      titulo: 'Facturación y Arrendamiento de Almacenes Comerciales',
      tipo: 'Menor',
      resumenAdministrativo: [
        'Módulo de administración y facturación mensual de alquiler de almacenes comerciales para socios e inquilinos.',
        'Asignación de almacenes y generación masiva de cargos fijos de arriendo.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Base de Datos',
          items: [
            'Migración 00072: Tabla public.ocupaciones_almacenes y triggers de consistencia de titularidad.'
          ]
        },
        {
          categoria: 'Frontend',
          items: [
            'Componente pages/facturacion/facturacion-almacenes.component.ts y diálogo asignar-almacen-dialog.component.ts.'
          ]
        }
      ],
      commits: ['f6dc793', '58d2e81', 'd7528ba'],
      migraciones: ['00072_alquiler_almacenes.sql']
    },
    {
      version: '2.0.0',
      fecha: '29/05/2026',
      titulo: 'Lanzamiento Oficial del ERP en Producción (Go-Live)',
      tipo: 'Mayor',
      resumenAdministrativo: [
        'Puesta en marcha del ERP del Mercado Cooperativo Primero de Mayo en producción.',
        'Padrón maestro de socios, espacios y giros comerciales.',
        'Facturación mensual de cuotas comunitarias (Gastos Administrativos, Previsión Social, distribución de Agua y Luz).',
        'Ventanilla de cobranzas con soporte de pagos en efectivo, tarjeta y emisión de recibos térmicos y A4.',
        'Portal público de consultas en línea con enmascaramiento de datos personales.',
        'Manual de usuario y documentación técnica del sistema.'
      ],
      detallesTecnicos: [
        {
          categoria: 'Arquitectura Base',
          items: [
            'Angular 20 Standalone Components con Signals y Tailwind CSS v4.',
            'Backend en Supabase con políticas RLS y Procedimientos Almacenados ACID.',
            'Migración 00047: Enmascaramiento de PII en portal de consultas públicas.'
          ]
        }
      ],
      commits: ['650c839'],
      migraciones: ['00047_enmascarar_pii_portal_publico.sql']
    }
  ]
};

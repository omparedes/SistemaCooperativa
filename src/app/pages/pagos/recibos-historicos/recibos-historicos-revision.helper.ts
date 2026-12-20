import {
  CandidatoErpItem,
  EstadoReciboHistorico,
  LineaReciboHistorico,
  ReciboHistoricoResumen,
} from './recibos-historicos.model';

export type ResultadoRevisionOpcion =
  | 'INGRESO_FALTANTE'
  | 'CONCILIAR_ERP'
  | 'COBERTURA_APERTURA'
  | 'OBSERVADO'
  | 'PENDIENTE'
  | 'ANULADO';

export type EstadoEnvioRevision =
  | 'inactivo'
  | 'procesando'
  | 'confirmado'
  | 'rechazado'
  | 'incierto';

export interface OpcionRevisionConfig {
  id: ResultadoRevisionOpcion;
  titulo: string;
  descripcion: string;
  estadoTecnico: EstadoReciboHistorico;
  saldoInicialCubierto: boolean;
  grupo: 'principal' | 'secundario';
  permitidoRegularizacion: boolean;
  /** UX-002.01: oculta visualmente en el flujo operativo sin eliminar el contrato backend/histórico. */
  ocultaEnFlujoOperativo?: boolean;
}

export interface VerificacionesRevision {
  reciboFisicoVerificado: boolean;
  datosReciboVerificados: boolean;
  busquedaErpRealizada: boolean;
  ausenciaPagoEquivalente: boolean;
  existenciaPagoEquivalente: boolean;
  coberturaAperturaVerificada: boolean;
}

export interface DefinicionVerificacion {
  campo: keyof VerificacionesRevision;
  idDom: string;
  etiqueta: string;
}

export type OrigenConfirmacionRevision = 'rpc_directo' | 'verificacion_posterior' | null;

export type ResultadoPersistenciaRevision =
  | 'confirmado_verificado'
  | 'no_persistido'
  | 'conflicto_concurrente'
  | 'incierto_no_atribuible';

export interface MarcaInciertaLocal {
  versionPrevia: number;
  updatedAtPrevio: string;
  registradoAt: string;
}

export interface SnapshotRevisionPrevia {
  reciboId: number;
  versionActual: number;
  updatedAt: string;
  estado: EstadoReciboHistorico;
  pagoErpVinculadoId: number | null;
  saldoInicialCubierto: boolean;
}

export interface VersionRevisionResumen {
  version_numero: number;
  tipo_evento: string;
  estado_nuevo: string;
  motivo: string | null;
  actor_nombre: string | null;
}

export interface DetallePersistenciaActual {
  cabecera: ReciboHistoricoResumen & { evidencia_conciliacion?: string | null };
  versiones: VersionRevisionResumen[];
}

export interface ExpectativaRevision {
  reciboId: number;
  nuevoEstado: EstadoReciboHistorico;
  pagoErpVinculadoId: number | null;
  saldoInicialCubierto: boolean;
  motivo: string;
  evidencia: string | null;
  actorNombre?: string | null;
}

export interface ValidacionRevisionResultado {
  valido: boolean;
  erroresPorCampo: Record<string, string>;
  primerCampoInvalido: string | null;
  mensajeResumen: string | null;
}

export const ESTADO_RECIBO_ETIQUETAS: Record<EstadoReciboHistorico, string> = {
  BORRADOR: 'Borrador',
  REGISTRADO_PENDIENTE: 'Pendiente de revisión',
  OBSERVADO: 'Observado',
  CONCILIADO_EXISTENTE: 'Conciliado (existente / apertura)',
  RECONOCIDO_FALTANTE: 'Ingreso faltante reconocido',
  ANULADO: 'Anulado',
};

export const OPCIONES_REVISION: ReadonlyArray<OpcionRevisionConfig> = [
  {
    id: 'INGRESO_FALTANTE',
    titulo: 'Ingreso faltante',
    descripcion: 'El recibo físico corresponde a un pago que no está registrado en el ERP.',
    estadoTecnico: 'RECONOCIDO_FALTANTE',
    saldoInicialCubierto: false,
    grupo: 'principal',
    permitidoRegularizacion: false,
  },
  {
    id: 'CONCILIAR_ERP',
    titulo: 'Conciliar con pago existente',
    descripcion: 'El recibo físico corresponde a un pago ya registrado en el ERP.',
    estadoTecnico: 'CONCILIADO_EXISTENTE',
    saldoInicialCubierto: false,
    grupo: 'principal',
    permitidoRegularizacion: false,
  },
  {
    id: 'COBERTURA_APERTURA',
    titulo: 'Cubierto por saldo inicial o apertura',
    descripcion: 'El importe quedó cubierto en el corte o saldo inicial (sin nuevo ingreso).',
    estadoTecnico: 'CONCILIADO_EXISTENTE',
    saldoInicialCubierto: true,
    grupo: 'principal',
    permitidoRegularizacion: false,
    ocultaEnFlujoOperativo: true,
  },
  {
    id: 'OBSERVADO',
    titulo: 'Observado',
    descripcion: 'Evidencia incompleta, duda razonable o diferencia pendiente de aclaración.',
    estadoTecnico: 'OBSERVADO',
    saldoInicialCubierto: false,
    grupo: 'secundario',
    permitidoRegularizacion: true,
  },
  {
    id: 'PENDIENTE',
    titulo: 'Pendiente de revisión',
    descripcion: 'Devolver el recibo a la cola de pendientes sin cerrar decisión.',
    estadoTecnico: 'REGISTRADO_PENDIENTE',
    saldoInicialCubierto: false,
    grupo: 'secundario',
    permitidoRegularizacion: true,
  },
  {
    id: 'ANULADO',
    titulo: 'Anulado',
    descripcion: 'El recibo físico fue anulado y no representa un ingreso exigible.',
    estadoTecnico: 'ANULADO',
    saldoInicialCubierto: false,
    grupo: 'secundario',
    permitidoRegularizacion: true,
  },
];

export const DEFINICIONES_VERIFICACION: Record<keyof VerificacionesRevision, DefinicionVerificacion> = {
  reciboFisicoVerificado: {
    campo: 'reciboFisicoVerificado',
    idDom: 'chk-recibo-fisico',
    etiqueta: 'Recibo físico original verificado',
  },
  datosReciboVerificados: {
    campo: 'datosReciboVerificados',
    idDom: 'chk-datos-recibo',
    etiqueta: 'Pagador, fecha, conceptos e importes verificados',
  },
  busquedaErpRealizada: {
    campo: 'busquedaErpRealizada',
    idDom: 'chk-busqueda-erp',
    etiqueta: 'Búsqueda ERP realizada',
  },
  ausenciaPagoEquivalente: {
    campo: 'ausenciaPagoEquivalente',
    idDom: 'chk-ausencia-erp',
    etiqueta: 'Ausencia de pago equivalente en ERP verificada',
  },
  existenciaPagoEquivalente: {
    campo: 'existenciaPagoEquivalente',
    idDom: 'chk-existencia-erp',
    etiqueta: 'Existencia y correspondencia de pago ERP verificada',
  },
  coberturaAperturaVerificada: {
    campo: 'coberturaAperturaVerificada',
    idDom: 'chk-cobertura-apertura',
    etiqueta: 'Cobertura por saldo inicial o apertura verificada',
  },
};

export const AVISO_RECIBO_FISICO_NO_ACREDITA_AUSENCIA =
  'La existencia de un recibo físico no acredita automáticamente que el ingreso esté ausente del ERP.';

export function crearVerificacionesVacias(): VerificacionesRevision {
  return {
    reciboFisicoVerificado: false,
    datosReciboVerificados: false,
    busquedaErpRealizada: false,
    ausenciaPagoEquivalente: false,
    existenciaPagoEquivalente: false,
    coberturaAperturaVerificada: false,
  };
}

export function obtenerEtiquetaEstado(
  estado: EstadoReciboHistorico,
  opciones?: { saldoInicialCubierto?: boolean; pagoErpVinculadoId?: number | null },
): string {
  if (estado === 'CONCILIADO_EXISTENTE') {
    if (opciones?.saldoInicialCubierto) return 'Cubierto por apertura';
    if (opciones?.pagoErpVinculadoId) return 'Conciliado con ERP';
  }
  return ESTADO_RECIBO_ETIQUETAS[estado] ?? estado;
}

export function obtenerBadgeClaseEstado(
  estado: EstadoReciboHistorico,
  saldoInicialCubierto?: boolean,
): string {
  switch (estado) {
    case 'RECONOCIDO_FALTANTE':
      return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200';
    case 'CONCILIADO_EXISTENTE':
      return saldoInicialCubierto
        ? 'bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200'
        : 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200';
    case 'OBSERVADO':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200';
    case 'ANULADO':
      return 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-200';
    case 'REGISTRADO_PENDIENTE':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-200';
    default:
      return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200';
  }
}

export function obtenerOpcionesRevision(esRegularizacion: boolean): OpcionRevisionConfig[] {
  const activas = OPCIONES_REVISION.filter(o => !o.ocultaEnFlujoOperativo);
  return esRegularizacion
    ? activas.filter(o => o.permitidoRegularizacion)
    : activas;
}

export function esOpcionRevisionHabilitadaEnUI(
  opcion: ResultadoRevisionOpcion,
  esRegularizacion = false,
): boolean {
  const cfg = OPCIONES_REVISION.find(o => o.id === opcion);
  if (!cfg || cfg.ocultaEnFlujoOperativo) return false;
  if (esRegularizacion && !cfg.permitidoRegularizacion) return false;
  return true;
}

export function obtenerConfigOpcionRevision(opcion: ResultadoRevisionOpcion): OpcionRevisionConfig {
  return OPCIONES_REVISION.find(o => o.id === opcion) ?? OPCIONES_REVISION[0];
}

export function obtenerOpcionInicialDesdeCabecera(cab: ReciboHistoricoResumen): ResultadoRevisionOpcion {
  if (cab.regularizacion_tarjetas) return 'OBSERVADO';
  if (cab.estado === 'CONCILIADO_EXISTENTE') {
    // UX-002.01: Nunca preseleccionar COBERTURA_APERTURA; si el registro histórico
    // fue clasificado previamente como apertura, mostrarlo como solo lectura y usar OBSERVADO.
    return cab.saldo_inicial_cubierto ? 'OBSERVADO' : 'CONCILIAR_ERP';
  }
  if (cab.estado === 'OBSERVADO') return 'OBSERVADO';
  if (cab.estado === 'ANULADO') return 'ANULADO';
  return 'INGRESO_FALTANTE';
}

export function obtenerVerificacionesRequeridas(
  opcion: ResultadoRevisionOpcion,
  esRegularizacion = false,
): DefinicionVerificacion[] {
  if (esRegularizacion) {
    return [DEFINICIONES_VERIFICACION.reciboFisicoVerificado];
  }
  switch (opcion) {
    case 'INGRESO_FALTANTE':
      return [
        DEFINICIONES_VERIFICACION.reciboFisicoVerificado,
        DEFINICIONES_VERIFICACION.datosReciboVerificados,
        DEFINICIONES_VERIFICACION.busquedaErpRealizada,
        DEFINICIONES_VERIFICACION.ausenciaPagoEquivalente,
      ];
    case 'CONCILIAR_ERP':
      return [
        DEFINICIONES_VERIFICACION.reciboFisicoVerificado,
        DEFINICIONES_VERIFICACION.datosReciboVerificados,
        DEFINICIONES_VERIFICACION.busquedaErpRealizada,
        DEFINICIONES_VERIFICACION.existenciaPagoEquivalente,
      ];
    case 'COBERTURA_APERTURA':
      return [
        DEFINICIONES_VERIFICACION.reciboFisicoVerificado,
        DEFINICIONES_VERIFICACION.datosReciboVerificados,
        DEFINICIONES_VERIFICACION.busquedaErpRealizada,
        DEFINICIONES_VERIFICACION.coberturaAperturaVerificada,
      ];
    default:
      return [DEFINICIONES_VERIFICACION.reciboFisicoVerificado];
  }
}

export function requiereSustentoDetallado(
  opcion: ResultadoRevisionOpcion,
  cab: Pick<ReciboHistoricoResumen, 'transferencia_sin_referencia'>,
): { requerido: boolean; minimoCaracteres: number; motivo: string | null } {
  if (opcion === 'COBERTURA_APERTURA') {
    return {
      requerido: true,
      minimoCaracteres: 10,
      motivo: 'La cobertura por saldo inicial o apertura exige sustento detallado (mínimo 10 caracteres).',
    };
  }
  if (opcion === 'INGRESO_FALTANTE' && cab.transferencia_sin_referencia) {
    return {
      requerido: true,
      minimoCaracteres: 10,
      motivo: 'Transferencia sin referencia bancaria: requiere sustento documental detallado (mínimo 10 caracteres).',
    };
  }
  if (opcion === 'OBSERVADO') {
    return {
      requerido: true,
      minimoCaracteres: 5,
      motivo: 'Indique el motivo de observación (mínimo 5 caracteres).',
    };
  }
  if (opcion === 'ANULADO') {
    return {
      requerido: true,
      minimoCaracteres: 5,
      motivo: 'Indique el motivo de anulación (mínimo 5 caracteres).',
    };
  }
  return { requerido: false, minimoCaracteres: 0, motivo: null };
}

function resumirLineas(lineas: LineaReciboHistorico[]): string {
  if (!lineas || lineas.length === 0) return 'Sin líneas detalladas';
  return lineas
    .map(l => {
      const per = l.periodo_anio || l.periodo_mes
        ? ` ${l.periodo_anio ?? '-'}/${String(l.periodo_mes ?? '-').padStart(2, '0')}`
        : '';
      const ref = l.referencia_bancaria ? ` [ref:${l.referencia_bancaria}]` : '';
      return `${l.concepto_descripcion || 'Concepto'}${per} (${l.metodo_pago}${ref}): S/ ${Number(l.monto || 0).toFixed(2)}`;
    })
    .join('; ');
}

export function generarEvidenciaYMotivoRevision(params: {
  cabecera: ReciboHistoricoResumen;
  detalle: LineaReciboHistorico[];
  opcion: ResultadoRevisionOpcion;
  verificaciones: VerificacionesRevision;
  candidatoErp: CandidatoErpItem | null;
  pagoErpId: number | null;
  observacionesAdicionales: string;
}): {
  evidencia: string | null;
  motivo: string;
  verificacionesConfirmadas: string[];
} {
  const { cabecera, detalle, opcion, verificaciones, candidatoErp, pagoErpId, observacionesAdicionales } = params;
  const esReg = Boolean(cabecera.regularizacion_tarjetas);
  const cfg = obtenerConfigOpcionRevision(opcion);
  const reqs = obtenerVerificacionesRequeridas(opcion, esReg);
  const confirmadas = reqs.filter(r => verificaciones[r.campo]).map(r => r.etiqueta);

  const folio = `${cabecera.serie_fisica}-${cabecera.numero_fisico}`;
  const pagador = cabecera.pagador_nombre?.trim() || cabecera.tercero_nombre?.trim() || 'Sin pagador';
  const puesto = cabecera.numero_puesto ? ` (Pto ${cabecera.numero_puesto})` : '';
  const total = Number(cabecera.regularizacion_tarjetas?.importe_documental ?? cabecera.total_general ?? 0).toFixed(2);
  const obs = observacionesAdicionales.trim();

  const partesRefErp: string[] = [];
  if (opcion === 'CONCILIAR_ERP') {
    if (candidatoErp) {
      partesRefErp.push(
        `Ref ERP: #${candidatoErp.pago_id} ${candidatoErp.codigo_transaccion} (${candidatoErp.fecha_lima}, S/ ${Number(candidatoErp.monto_total).toFixed(2)})`,
      );
    } else if (pagoErpId !== null) {
      partesRefErp.push(`Ref ERP: Pago #${pagoErpId} (ID manual)`);
    }
  }

  const partesMotivo: string[] = [
    `Revisión ${folio} (${cabecera.codigo_talonario}, ${cabecera.fecha_recibo}) → ${cfg.titulo}.`,
  ];
  if (partesRefErp.length > 0) {
    partesMotivo.push(partesRefErp[0] + '.');
  }
  if (obs) {
    partesMotivo.push(`Obs: ${obs}`);
  }
  const motivo = partesMotivo.join(' ');

  if (esReg) {
    return { evidencia: null, motivo, verificacionesConfirmadas: confirmadas };
  }

  const partesEvidencia: string[] = [
    `Recibo ${folio}`,
    `Talonario ${cabecera.codigo_talonario}`,
    `Fecha ${cabecera.fecha_recibo}`,
    `Pagador ${pagador}${puesto}`,
    `Importe S/ ${total}`,
    `Detalle: ${resumirLineas(detalle)}`,
    `Resultado: ${cfg.titulo}`,
  ];
  if (partesRefErp.length > 0) {
    partesEvidencia.push(partesRefErp[0]);
  }
  if (confirmadas.length > 0) {
    partesEvidencia.push(`Verificado: ${confirmadas.join('; ')}`);
  }
  if (obs) {
    partesEvidencia.push(`Sustento/Obs: ${obs}`);
  }

  return {
    evidencia: partesEvidencia.join(' | '),
    motivo,
    verificacionesConfirmadas: confirmadas,
  };
}

export function validarRevisionFrontend(params: {
  esAdmin: boolean;
  cabecera: ReciboHistoricoResumen;
  opcion: ResultadoRevisionOpcion;
  verificaciones: VerificacionesRevision;
  pagoErpId: number | null;
  candidatoErp: CandidatoErpItem | null;
  observacionesAdicionales: string;
  evidenciaGenerada: string | null;
  motivoGenerado: string;
  bloquearOpcionesOcultas?: boolean;
}): ValidacionRevisionResultado {
  const {
    esAdmin,
    cabecera,
    opcion,
    verificaciones,
    pagoErpId,
    candidatoErp,
    observacionesAdicionales,
    evidenciaGenerada,
    motivoGenerado,
    bloquearOpcionesOcultas = false,
  } = params;
  const errores: Record<string, string> = {};
  let primerCampo: string | null = null;
  const registrarError = (campo: string, mensaje: string): void => {
    if (!errores[campo]) {
      errores[campo] = mensaje;
      if (!primerCampo) primerCampo = campo;
    }
  };

  if (!esAdmin) {
    registrarError('rev-permiso', 'Solo un Administrador puede confirmar revisiones o conciliaciones.');
    return {
      valido: false,
      erroresPorCampo: errores,
      primerCampoInvalido: primerCampo,
      mensajeResumen: errores['rev-permiso'],
    };
  }

  const esReg = Boolean(cabecera.regularizacion_tarjetas);
  const cfg = obtenerConfigOpcionRevision(opcion);
  if (bloquearOpcionesOcultas && cfg.ocultaEnFlujoOperativo) {
    registrarError(
      'rev-opcion',
      'La opción seleccionada no está habilitada en el flujo operativo actual. Elija Ingreso faltante o Conciliar con pago existente.',
    );
  }
  if (esReg && !cfg.permitidoRegularizacion) {
    registrarError('rev-opcion', 'La regularización de tarjetas solo admite Observado, Pendiente o Anulado.');
  }

  const reqs = obtenerVerificacionesRequeridas(opcion, esReg);
  for (const req of reqs) {
    if (!verificaciones[req.campo]) {
      registrarError(req.idDom, `Confirme la verificación: "${req.etiqueta}".`);
    }
  }

  if (opcion === 'INGRESO_FALTANTE') {
    if (Number(cabecera.total_general) <= 0) {
      registrarError('rev-opcion', 'No se puede reconocer como ingreso faltante un recibo sin importe mayor a 0.');
    }
    if (cabecera.atribucion_estado === 'AMBIGUA') {
      registrarError('rev-opcion', 'El recibo tiene atribución AMBIGUA: corrija pagador/puesto o márquelo como Observado.');
    }
  }

  if (opcion === 'CONCILIAR_ERP') {
    if (!pagoErpId || !Number.isInteger(pagoErpId) || pagoErpId <= 0) {
      registrarError('rev-candidatos-erp', 'Seleccione un pago ERP elegible o ingrese un ID numérico entero positivo.');
    } else if (candidatoErp) {
      if (candidatoErp.anulado) {
        registrarError('rev-candidatos-erp', `El pago ERP #${candidatoErp.pago_id} está anulado y no es elegible.`);
      } else if (candidatoErp.ya_vinculado) {
        registrarError('rev-candidatos-erp', `El pago ERP #${candidatoErp.pago_id} ya está vinculado a otro recibo.`);
      } else if (Math.round(Number(candidatoErp.monto_total) * 100) !== Math.round(Number(cabecera.total_general) * 100)) {
        registrarError(
          'rev-candidatos-erp',
          `El importe del pago ERP #${candidatoErp.pago_id} (S/ ${Number(candidatoErp.monto_total).toFixed(2)}) no coincide exactamente con el recibo (S/ ${Number(cabecera.total_general).toFixed(2)}).`,
        );
      }
    }
  }

  const obs = observacionesAdicionales.trim();
  const sustentoReq = requiereSustentoDetallado(opcion, cabecera);
  if (sustentoReq.requerido && obs.length < sustentoReq.minimoCaracteres) {
    registrarError(
      'rev-observaciones',
      sustentoReq.motivo ?? `Ingrese sustento adicional (mínimo ${sustentoReq.minimoCaracteres} caracteres).`,
    );
  }

  if (motivoGenerado.trim().length < 5) {
    registrarError('rev-observaciones', 'El motivo generado debe tener al menos 5 caracteres.');
  }

  if (!esReg && (opcion === 'INGRESO_FALTANTE' || opcion === 'CONCILIAR_ERP' || opcion === 'COBERTURA_APERTURA')) {
    const minEv = opcion === 'COBERTURA_APERTURA' || (opcion === 'INGRESO_FALTANTE' && cabecera.transferencia_sin_referencia) ? 10 : 5;
    if ((evidenciaGenerada ?? '').trim().length < minEv) {
      registrarError('rev-observaciones', `La evidencia documental debe tener al menos ${minEv} caracteres.`);
    }
  }

  const mensajes = Object.values(errores);
  return {
    valido: mensajes.length === 0,
    erroresPorCampo: errores,
    primerCampoInvalido: primerCampo,
    mensajeResumen: mensajes.length > 0 ? mensajes[0] : null,
  };
}

export function esErrorDeRedOCierreIncertidumbre(mensaje: string): boolean {
  return /fetch|network|timeout|timed?\s*out|aborted|failed to fetch|connection|socket|lost|econn/i.test(mensaje);
}

export function evaluarPersistenciaRevision(
  previo: SnapshotRevisionPrevia,
  actual: DetallePersistenciaActual,
  esperado: ExpectativaRevision,
): ResultadoPersistenciaRevision {
  const cab = actual.cabecera;
  if (cab.id !== previo.reciboId || cab.id !== esperado.reciboId) {
    return 'incierto_no_atribuible';
  }
  if (cab.version_actual === previo.versionActual && cab.updated_at === previo.updatedAt) {
    return 'no_persistido';
  }
  if (cab.version_actual > previo.versionActual + 1) {
    return 'conflicto_concurrente';
  }
  if (cab.version_actual !== previo.versionActual + 1) {
    return 'incierto_no_atribuible';
  }

  const mismoEstado = cab.estado === esperado.nuevoEstado;
  const mismoSaldo = Boolean(cab.saldo_inicial_cubierto) === Boolean(esperado.saldoInicialCubierto);
  const mismoPago = (cab.pago_erp_vinculado_id ?? null) === (esperado.pagoErpVinculadoId ?? null);
  if (!mismoEstado || !mismoSaldo || !mismoPago) {
    return 'conflicto_concurrente';
  }

  if (esperado.evidencia !== null) {
    const evActual = (cab.evidencia_conciliacion ?? '').trim();
    const evEsperada = esperado.evidencia.trim();
    if (!evActual) {
      return 'incierto_no_atribuible';
    }
    if (evActual !== evEsperada) {
      return 'conflicto_concurrente';
    }
  }

  const evento = (actual.versiones ?? []).find(v => v.version_numero === cab.version_actual);
  if (!evento) {
    return 'incierto_no_atribuible';
  }
  if (evento.estado_nuevo !== esperado.nuevoEstado) {
    return 'conflicto_concurrente';
  }
  if ((evento.motivo ?? '').trim() !== esperado.motivo.trim()) {
    return 'conflicto_concurrente';
  }
  if (esperado.actorNombre && evento.actor_nombre) {
    if (evento.actor_nombre.trim().toLowerCase() !== esperado.actorNombre.trim().toLowerCase()) {
      return 'conflicto_concurrente';
    }
  }

  return 'confirmado_verificado';
}

const STORAGE_KEY_INCIERTO = 'sigcoop_rh_incierto_v1';

function leerMapaInciertas(): Record<string, MarcaInciertaLocal> {
  try {
    if (typeof sessionStorage === 'undefined') return {};
    const raw = sessionStorage.getItem(STORAGE_KEY_INCIERTO);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, MarcaInciertaLocal>) : {};
  } catch {
    return {};
  }
}

function escribirMapaInciertas(mapa: Record<string, MarcaInciertaLocal>): void {
  try {
    if (typeof sessionStorage === 'undefined') return;
    if (Object.keys(mapa).length === 0) {
      sessionStorage.removeItem(STORAGE_KEY_INCIERTO);
    } else {
      sessionStorage.setItem(STORAGE_KEY_INCIERTO, JSON.stringify(mapa));
    }
  } catch {
    // Silencioso si storage no está disponible
  }
}

/** Marca local mínima sin PII ni credenciales para impedir reenvío ciego tras cierre/F5. */
export function leerMarcaInciertaLocal(reciboId: number): MarcaInciertaLocal | null {
  const mapa = leerMapaInciertas();
  return mapa[String(reciboId)] ?? null;
}

export function guardarMarcaInciertaLocal(reciboId: number, marca: MarcaInciertaLocal): void {
  const mapa = leerMapaInciertas();
  mapa[String(reciboId)] = {
    versionPrevia: marca.versionPrevia,
    updatedAtPrevio: marca.updatedAtPrevio,
    registradoAt: marca.registradoAt,
  };
  escribirMapaInciertas(mapa);
}

export function limpiarMarcaInciertaLocal(reciboId: number): void {
  const mapa = leerMapaInciertas();
  const key = String(reciboId);
  if (key in mapa) {
    delete mapa[key];
    escribirMapaInciertas(mapa);
  }
}

export function buscarSiguientePendienteId(
  lista: ReciboHistoricoResumen[],
  idActual: number,
): number | null {
  const esPendiente = (r: ReciboHistoricoResumen): boolean =>
    r.id !== idActual && (r.estado === 'REGISTRADO_PENDIENTE' || r.estado === 'OBSERVADO');
  const idxActual = lista.findIndex(r => r.id === idActual);
  if (idxActual >= 0) {
    const despues = lista.slice(idxActual + 1).find(esPendiente);
    if (despues) return despues.id;
  }
  const cualquiera = lista.find(esPendiente);
  return cualquiera ? cualquiera.id : null;
}

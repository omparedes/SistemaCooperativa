import { Injectable, signal } from '@angular/core';

export type TipoClasificacionHistorica =
  | 'VINCULAR_PAGO_EXISTENTE'
  | 'APLICAR_DEUDA_EXISTENTE'
  | 'CREAR_CARGO_Y_PAGO_VALIDADO'
  | 'REVISION_MANUAL';

export type EstadoOcupacionFecha =
  | 'VALIDO'
  | 'OTRO_OCUPANTE'
  | 'SIN_VALIDACION'
  | 'AMBIGUO';

export interface TalonarioCorteConfig {
  serie: string;
  fechaInicio: string; // YYYY-MM-DD (mínimo 2026-01-01)
  fechaCorteReal: string | null; // Configurable por talonario; null si aún está pendiente
}

export interface EntradaReciboHistorico {
  serie: string;
  numeroFisico: string; // Texto preservando ceros a la izquierda, ej. "000145"
  tipoPersona: 'socio' | 'inquilino';
  fechaFisica: string; // YYYY-MM-DD
  fechaPago: string; // YYYY-MM-DD
  periodoAnio: number;
  periodoMes: number;
  responsableHistorico: string;
  codigoPuesto: string;
  concepto: string;
  importe: number;
  metodoPago: 'Efectivo' | 'Transferencia';
  estadoFisico: 'Vigente' | 'Anulado';
  referenciaRibPrevia: string;
}

export interface ContextoClasificacionHistorica {
  ocupanteVigenteEnFecha: EstadoOcupacionFecha;
  pagoExistenteRib?: string | null;
  coincidenciaExactaPago?: boolean;
  coincidenciaSoloMontoYFecha?: boolean;
  deudaExistentePendiente?: number | null;
  periodoCerrado?: boolean;
  saldoInicialInconsistente?: boolean;
  talonario?: TalonarioCorteConfig | null;
  recibosRegistrados?: Pick<EntradaReciboHistorico, 'serie' | 'numeroFisico' | 'estadoFisico'>[];
}

export interface ResultadoClasificacionHistorica {
  clasificacion: TipoClasificacionHistorica;
  etiqueta: string;
  motivos: string[];
  claveCompuesta: string;
  numeroNormalizado: string;
  referenciaRibConservada: string | null;
  bloqueadoPorRevision: boolean;
}

export interface RegistroPreviewHistorico {
  id: string;
  entrada: EntradaReciboHistorico;
  contexto: ContextoClasificacionHistorica;
  resultado: ResultadoClasificacionHistorica;
  capturadoEn: string;
}

export function claveDocumentoFisico(serie: string, numeroFisico: string): string {
  const s = serie.trim().toUpperCase();
  const n = numeroFisico.trim(); // Conserva ceros a la izquierda intactos
  return `${s}::${n}`;
}

/**
 * Clasificador determinístico puramente en memoria para recibos físicos históricos (H1.1).
 * NO realiza escrituras en base de datos, NO invoca secuencias RIB ni modifica saldos.
 */
export function clasificarReciboHistorico(
  entrada: EntradaReciboHistorico,
  contexto: ContextoClasificacionHistorica,
): ResultadoClasificacionHistorica {
  const serieClean = entrada.serie.trim().toUpperCase();
  const numClean = entrada.numeroFisico.trim();
  const clave = claveDocumentoFisico(serieClean, numClean);
  const motivos: string[] = [];

  if (!serieClean) motivos.push('Falta especificar la serie del talonario físico.');
  if (!numClean) motivos.push('Falta especificar el número físico (texto con ceros).');

  if (entrada.fechaFisica < '2026-01-01') {
    motivos.push('La fecha física es anterior al límite de alcance (2026-01-01).');
  }

  const fechaCorte = contexto.talonario?.fechaCorteReal ?? null;
  if (fechaCorte && entrada.fechaFisica > fechaCorte) {
    motivos.push(`La fecha física (${entrada.fechaFisica}) supera el corte real configurado (${fechaCorte}) para la serie ${serieClean || '—'}.`);
  }

  if (entrada.estadoFisico === 'Vigente' && (!Number.isFinite(entrada.importe) || entrada.importe <= 0)) {
    motivos.push('Un recibo físico vigente requiere un importe mayor a cero.');
  }

  const previoMismoTalonario = (contexto.recibosRegistrados ?? []).find(
    r => claveDocumentoFisico(r.serie, r.numeroFisico) === clave,
  );
  if (previoMismoTalonario) {
    if (previoMismoTalonario.estadoFisico === 'Anulado') {
      motivos.push(
        `El número físico ${serieClean}-${numClean} figura como Anulado y no puede reutilizarse ni reasignarse.`,
      );
    } else {
      motivos.push(
        `El número físico ${serieClean}-${numClean} ya se encuentra capturado en este talonario (posible duplicado).`,
      );
    }
  }

  if (contexto.ocupanteVigenteEnFecha === 'OTRO_OCUPANTE') {
    motivos.push('Cambio de ocupante detectado en el puesto a la fecha física indicada.');
  } else if (contexto.ocupanteVigenteEnFecha === 'AMBIGUO') {
    motivos.push('Ocupación ambigua (titularidad/arriendo superpuesto) en la fecha física.');
  } else if (contexto.ocupanteVigenteEnFecha === 'SIN_VALIDACION') {
    motivos.push('No se pudo verificar la ocupación del puesto en la fecha física indicada.');
  }

  if (contexto.periodoCerrado) {
    motivos.push('El período corresponde a un cierre o arqueo consolidado.');
  }
  if (contexto.saldoInicialInconsistente) {
    motivos.push('Presenta inconsistencia con saldo inicial / apertura.');
  }
  if (entrada.estadoFisico === 'Anulado') {
    motivos.push('Documento físico anulado: requiere registro documental sin generar ingreso ni liberar número.');
  }
  if (contexto.coincidenciaSoloMontoYFecha && !entrada.referenciaRibPrevia.trim() && !contexto.coincidenciaExactaPago) {
    motivos.push('Coincidencia solo por monto y fecha descartada: nunca se vincula automáticamente sin responsable y concepto confirmados.');
  }

  const refRib = entrada.referenciaRibPrevia.trim() || (contexto.coincidenciaExactaPago ? (contexto.pagoExistenteRib?.trim() || null) : null);

  if (motivos.length > 0) {
    return {
      clasificacion: 'REVISION_MANUAL',
      etiqueta: 'Revisión por ambigüedad / control',
      motivos,
      claveCompuesta: clave,
      numeroNormalizado: numClean,
      referenciaRibConservada: refRib,
      bloqueadoPorRevision: true,
    };
  }

  if (entrada.referenciaRibPrevia.trim() || (contexto.coincidenciaExactaPago && contexto.pagoExistenteRib)) {
    return {
      clasificacion: 'VINCULAR_PAGO_EXISTENTE',
      etiqueta: 'Vincular papel a pago ya digitado',
      motivos: [
        refRib
          ? `Mantiene la referencia RIB previa (${refRib}) sin duplicar ingresos ni regenerar correlativo.`
          : 'Pago existente confirmado por responsable, puesto, concepto y período.',
      ],
      claveCompuesta: clave,
      numeroNormalizado: numClean,
      referenciaRibConservada: refRib,
      bloqueadoPorRevision: false,
    };
  }

  const pendiente = Number(contexto.deudaExistentePendiente ?? 0);
  if (pendiente >= entrada.importe && pendiente > 0) {
    return {
      clasificacion: 'APLICAR_DEUDA_EXISTENTE',
      etiqueta: 'Aplicar a deuda existente',
      motivos: [
        `Ocupación válida en ${entrada.fechaFisica} y deuda existente con pendiente suficiente (S/ ${pendiente.toFixed(2)}).`,
      ],
      claveCompuesta: clave,
      numeroNormalizado: numClean,
      referenciaRibConservada: null,
      bloqueadoPorRevision: false,
    };
  }

  return {
    clasificacion: 'CREAR_CARGO_Y_PAGO_VALIDADO',
    etiqueta: 'Crear cargo y pago tras validar ocupación',
    motivos: [
      `Ocupación verificada el ${entrada.fechaFisica}, período abierto y sin cargo/pago previo equivalente.`,
    ],
    claveCompuesta: clave,
    numeroNormalizado: numClean,
    referenciaRibConservada: null,
    bloqueadoPorRevision: false,
  };
}

@Injectable({ providedIn: 'root' })
export class RecibosHistoricosPreviewService {
  readonly cargaHabilitada = signal<boolean>(true);
  readonly talonarios = signal<TalonarioCorteConfig[]>([
    { serie: '001', fechaInicio: '2026-01-01', fechaCorteReal: null },
    { serie: '002', fechaInicio: '2026-01-01', fechaCorteReal: null },
  ]);
  readonly registros = signal<RegistroPreviewHistorico[]>([]);

  setCargaHabilitada(habilitada: boolean): void {
    this.cargaHabilitada.set(habilitada);
  }

  configurarCorteTalonario(serie: string, fechaCorteReal: string | null): void {
    const sClean = serie.trim().toUpperCase();
    if (!sClean) return;
    const existe = this.talonarios().some(t => t.serie === sClean);
    if (existe) {
      this.talonarios.update(lista =>
        lista.map(t => (t.serie === sClean ? { ...t, fechaCorteReal: fechaCorteReal || null } : t)),
      );
    } else {
      this.talonarios.update(lista => [
        ...lista,
        { serie: sClean, fechaInicio: '2026-01-01', fechaCorteReal: fechaCorteReal || null },
      ]);
    }
  }

  simularCaptura(
    entrada: EntradaReciboHistorico,
    contexto: Omit<ContextoClasificacionHistorica, 'talonario' | 'recibosRegistrados'>,
  ): RegistroPreviewHistorico {
    if (!this.cargaHabilitada()) {
      throw new Error('La captura de simulación histórica está deshabilitada; solo consulta activa.');
    }

    const serieClean = entrada.serie.trim().toUpperCase();
    const talonario = this.talonarios().find(t => t.serie === serieClean) ?? null;
    const existentes = this.registros().map(r => r.entrada);

    const resultado = clasificarReciboHistorico(entrada, {
      ...contexto,
      talonario,
      recibosRegistrados: existentes,
    });

    const registro: RegistroPreviewHistorico = {
      id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      entrada: {
        ...entrada,
        serie: serieClean,
        numeroFisico: entrada.numeroFisico.trim(),
      },
      contexto: { ...contexto, talonario },
      resultado,
      capturadoEn: new Date().toISOString(),
    };

    this.registros.update(prev => [registro, ...prev]);
    return registro;
  }

  buscarEnVistaPrevia(filtroSerieNumero: string, filtroPagadorPuesto: string): RegistroPreviewHistorico[] {
    const docQ = filtroSerieNumero.trim().toLowerCase();
    const txtQ = filtroPagadorPuesto.trim().toLowerCase();
    return this.registros().filter(r => {
      const docMatch = !docQ
        || `${r.entrada.serie}-${r.entrada.numeroFisico}`.toLowerCase().includes(docQ)
        || r.entrada.numeroFisico.toLowerCase().includes(docQ)
        || r.entrada.referenciaRibPrevia.toLowerCase().includes(docQ);
      const txtMatch = !txtQ
        || r.entrada.responsableHistorico.toLowerCase().includes(txtQ)
        || r.entrada.codigoPuesto.toLowerCase().includes(txtQ)
        || r.entrada.concepto.toLowerCase().includes(txtQ);
      return docMatch && txtMatch;
    });
  }

  limpiarSimulacion(): void {
    this.registros.set([]);
  }
}

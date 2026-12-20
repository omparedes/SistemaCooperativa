import { errorEscrituraCaja } from '../../shared/utils/errores';
import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from './supabase.client';
import { construirFechaPagoLimaISO } from '../../shared/utils/fecha-lima.util';

export interface ReciboDetalleLinea {
  detalle_id: number;
  monto_id: number;
  concepto_id: number;
  concepto: string;
  codigo_puesto: string | null;
  periodo_anio: number;
  periodo_mes: number;
  monto_original: number;
  monto_aplicado: number;
}

export interface ReciboEmitidoItem {
  id: number;
  codigo_transaccion: string;
  documento_visible?: string | null;
  ejercicio_documental?: number | null;
  serie_documental?: string | null;
  estado_documental?: string | null;
  version_actual: number;
  requiere_revision: boolean;
  fecha_pago: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
  anulado: boolean;
  motivo_anulacion: string | null;
  monto_total: number;
  metodo_pago: 'Efectivo' | 'Transferencia';
  comprobante: string | null;
  observacion: string | null;
  tipo_pagador: 'socio' | 'inquilino';
  tipo_pagador_label: string;
  persona_id: number;
  nombre_pagador: string;
  dni_pagador: string;
  saldo_actual_pagador: number;
  puesto_id: number | null;
  codigo_puesto: string;
  cajero: string;
  tiene_ajuste_caja: boolean;
  total_aplicado: number | null;
  saldo_utilizado: number | null;
  excedente_generado?: number | null;
  ingreso_vigente?: number;
  tiene_snapshot_emision?: boolean;
  trazabilidad_detalle?: 'VERIFICADA' | 'INDETERMINADA' | string;
  detalle: ReciboDetalleLinea[];
}

export interface ReciboHistorialEvento {
  id: number;
  version_numero: number;
  tipo_evento: 'REIMPRESION' | 'CORRECCION_DATOS' | 'REDISTRIBUCION' | string;
  formato: string | null;
  motivo: string;
  snapshot_antes: Record<string, unknown> | null;
  snapshot_despues: Record<string, unknown> | null;
  created_at: string;
  actor: string;
}

export interface FiltrosRecibos {
  codigo: string;
  pagador: string;
  puesto: string;
  fecha_desde: string;
  fecha_hasta: string;
  tipo_fecha: 'pago' | 'emision';
  metodo: '' | 'Efectivo' | 'Transferencia';
  concepto_id: number | null;
  estado: 'todos' | 'vigentes' | 'anulados';
  limit?: number;
}

export interface CorregirReciboPayload {
  pago_id: number;
  fecha_pago_ymd: string;
  metodo_pago: 'Efectivo' | 'Transferencia';
  comprobante: string;
  limpiar_comprobante: boolean;
  observacion: string;
  motivo: string;
  expected_updated_at: string;
  idempotency_key: string;
  periodo_cerrado_hasta?: string | null;
}

export interface LineaRedistribucionInput {
  monto_id: number;
  monto_aplicado: number;
}

export interface RedistribuirConceptosPayload {
  pago_id: number;
  nueva_distribucion: LineaRedistribucionInput[];
  motivo: string;
  expected_updated_at: string;
  idempotency_key: string;
  periodo_cerrado_hasta?: string | null;
}

export interface DeudaElegibleRedistribucion {
  monto_id: number;
  concepto: string;
  codigo_puesto: string | null;
  periodo_anio: number;
  periodo_mes: number;
  monto_original: number;
  ya_pagado_otros: number;
  aplicado_actual: number;
  max_disponible: number;
  estado: string;
}

export interface ConceptoOpcion {
  id: number;
  nombre: string;
}

interface RawDetalleCcDeuda {
  id: number;
  concepto: string;
  codigo_puesto?: string | null;
  periodo_anio: number;
  periodo_mes: number;
  monto: number;
  estado: string;
  ya_pagado: number;
}

@Injectable({ providedIn: 'root' })
export class GestionRecibosService {
  private readonly db = inject(SUPABASE_CLIENT);

  private crearErrorRpc(error: { message: string; code?: string; details?: string; hint?: string }): Error {
    return Object.assign(new Error(error.message), {
      code: error.code,
      details: error.details,
      hint: error.hint,
    });
  }

  async listarConceptos(): Promise<ConceptoOpcion[]> {
    const { data, error } = await this.db
      .from('conceptos')
      .select('id, nombre')
      .is('deleted_at', null)
      .eq('activo', true)
      .order('nombre');
    if (error) throw this.crearErrorRpc(error);
    return (data ?? []) as unknown as ConceptoOpcion[];
  }

  async buscarRecibos(filtros: FiltrosRecibos): Promise<ReciboEmitidoItem[]> {
    const { data, error } = await this.db.rpc('rpc_buscar_recibos', {
      p_codigo:      filtros.codigo.trim() || null,
      p_pagador:     filtros.pagador.trim() || null,
      p_puesto:      filtros.puesto.trim() || null,
      p_fecha_desde: filtros.fecha_desde || null,
      p_fecha_hasta: filtros.fecha_hasta || null,
      p_tipo_fecha:  filtros.tipo_fecha,
      p_metodo:      filtros.metodo || null,
      p_concepto_id: filtros.concepto_id,
      p_estado:      filtros.estado,
      p_limit:       filtros.limit ?? 100,
    });
    if (error) throw this.crearErrorRpc(error);

    const rows = (data ?? []) as unknown as ReciboEmitidoItem[];
    return rows.map(r => ({
      ...r,
      version_actual:       Number(r.version_actual ?? 1),
      monto_total:          Number(r.monto_total ?? 0),
      saldo_actual_pagador: Number(r.saldo_actual_pagador ?? 0),
      total_aplicado:       r.total_aplicado === null || r.total_aplicado === undefined ? null : Number(r.total_aplicado),
      saldo_utilizado:      r.saldo_utilizado === null || r.saldo_utilizado === undefined ? null : Number(r.saldo_utilizado),
      excedente_generado:   r.excedente_generado === null || r.excedente_generado === undefined ? null : Number(r.excedente_generado),
      ingreso_vigente:      Number(r.ingreso_vigente ?? 0),
      tiene_snapshot_emision: Boolean(r.tiene_snapshot_emision),
      trazabilidad_detalle: r.trazabilidad_detalle ?? 'VERIFICADA',
      detalle: (r.detalle ?? []).map(d => ({
        ...d,
        monto_original: Number(d.monto_original ?? 0),
        monto_aplicado: Number(d.monto_aplicado ?? 0),
      })),
    }));
  }

  async obtenerHistorial(pagoId: number): Promise<ReciboHistorialEvento[]> {
    const { data, error } = await this.db.rpc('rpc_obtener_historial_recibo', {
      p_pago_id: pagoId,
    });
    if (error) throw this.crearErrorRpc(error);
    return (data ?? []) as unknown as ReciboHistorialEvento[];
  }

  async registrarReimpresion(
    pagoId: number,
    formato: 'A4' | 'TICKET_80MM',
    motivo: string,
  ): Promise<{ ok: boolean; historial_id: number; codigo_transaccion: string; version_actual: number }> {
    const { data, error } = await this.db.rpc('rpc_registrar_reimpresion_recibo', {
      p_pago_id: pagoId,
      p_formato: formato,
      p_motivo:  motivo.trim() || 'Reimpresión de copia solicitada en caja',
    });
    if (error) throw this.crearErrorRpc(error);
    return data as unknown as {
      ok: boolean;
      historial_id: number;
      codigo_transaccion: string;
      version_actual: number;
    };
  }

  async corregirRecibo(payload: CorregirReciboPayload): Promise<{
    ok: boolean;
    idempotente: boolean;
    pago_id: number;
    codigo_transaccion: string;
    version_actual: number;
    updated_at?: string;
  }> {
    const fechaPagoIso = construirFechaPagoLimaISO(payload.fecha_pago_ymd);
    const { data, error, status } = await this.db.rpc('rpc_corregir_recibo_emitido', {
      p_pago_id:               payload.pago_id,
      p_fecha_pago:            fechaPagoIso,
      p_metodo_pago:           payload.metodo_pago,
      p_comprobante:           payload.limpiar_comprobante ? null : (payload.comprobante.trim() || null),
      p_limpiar_comprobante:   payload.limpiar_comprobante,
      p_observacion:           payload.observacion.trim(),
      p_motivo:                payload.motivo.trim(),
      p_expected_updated_at:   payload.expected_updated_at,
      p_idempotency_key:       payload.idempotency_key,
      p_periodo_cerrado_hasta: payload.periodo_cerrado_hasta ?? null,
    });
    if (error) throw errorEscrituraCaja(error, status);
    return data as unknown as {
      ok: boolean;
      idempotente: boolean;
      pago_id: number;
      codigo_transaccion: string;
      version_actual: number;
      updated_at?: string;
    };
  }

  async cargarDeudasParaRedistribucion(
    recibo: ReciboEmitidoItem,
  ): Promise<DeudaElegibleRedistribucion[]> {
    const { data, error } = await this.db.rpc('rpc_cc_detalle_persona', {
      p_tipo: recibo.tipo_pagador,
      p_id:   recibo.persona_id,
    });
    if (error) throw new Error(error.message);

    const raw = (data ?? {}) as unknown as { deudas?: RawDetalleCcDeuda[] };
    const deudas = raw.deudas ?? [];
    const actualPorMonto = new Map<number, number>();
    for (const lin of recibo.detalle) {
      actualPorMonto.set(
        lin.monto_id,
        Math.round(((actualPorMonto.get(lin.monto_id) ?? 0) + Number(lin.monto_aplicado)) * 100) / 100,
      );
    }

    const elegibles = new Map<number, DeudaElegibleRedistribucion>();
    for (const d of deudas) {
      if (d.estado === 'Cancelado') continue;
      const aplicadoActual = actualPorMonto.get(d.id) ?? 0;
      const montoOrig = Number(d.monto ?? 0);
      const yaPagadoTotal = Number(d.ya_pagado ?? 0);
      const pagadoOtros = Math.max(0, Math.round((yaPagadoTotal - aplicadoActual) * 100) / 100);
      const maxDisp = Math.max(0, Math.round((montoOrig - pagadoOtros) * 100) / 100);
      if (maxDisp <= 0 && aplicadoActual <= 0) continue;

      elegibles.set(d.id, {
        monto_id:        d.id,
        concepto:        d.concepto,
        codigo_puesto:   d.codigo_puesto ?? null,
        periodo_anio:    Number(d.periodo_anio),
        periodo_mes:     Number(d.periodo_mes),
        monto_original:  montoOrig,
        ya_pagado_otros: pagadoOtros,
        aplicado_actual: aplicadoActual,
        max_disponible:  maxDisp,
        estado:          d.estado,
      });
    }

    // Garantizar que cualquier línea vigente del recibo aparezca aunque el puesto haya cambiado
    for (const lin of recibo.detalle) {
      if (!elegibles.has(lin.monto_id)) {
        const aplicado = Number(lin.monto_aplicado);
        const orig = Number(lin.monto_original || aplicado);
        elegibles.set(lin.monto_id, {
          monto_id:        lin.monto_id,
          concepto:        lin.concepto,
          codigo_puesto:   lin.codigo_puesto,
          periodo_anio:    Number(lin.periodo_anio),
          periodo_mes:     Number(lin.periodo_mes),
          monto_original:  orig,
          ya_pagado_otros: 0,
          aplicado_actual: aplicado,
          max_disponible:  orig,
          estado:          'Actual',
        });
      }
    }

    return Array.from(elegibles.values()).sort(
      (a, b) => a.periodo_anio - b.periodo_anio || a.periodo_mes - b.periodo_mes || a.monto_id - b.monto_id,
    );
  }

  async redistribuirConceptos(payload: RedistribuirConceptosPayload): Promise<{
    ok: boolean;
    idempotente: boolean;
    pago_id: number;
    codigo_transaccion: string;
    version_actual: number;
    updated_at?: string;
    total_aplicado?: number;
  }> {
    const { data, error, status } = await this.db.rpc('rpc_redistribuir_pago_conceptos', {
      p_pago_id:               payload.pago_id,
      p_nueva_distribucion:    payload.nueva_distribucion,
      p_motivo:                payload.motivo.trim(),
      p_expected_updated_at:   payload.expected_updated_at,
      p_idempotency_key:       payload.idempotency_key,
      p_periodo_cerrado_hasta: payload.periodo_cerrado_hasta ?? null,
    });
    if (error) throw errorEscrituraCaja(error, status);
    return data as unknown as {
      ok: boolean;
      idempotente: boolean;
      pago_id: number;
      codigo_transaccion: string;
      version_actual: number;
      updated_at?: string;
      total_aplicado?: number;
    };
  }
}

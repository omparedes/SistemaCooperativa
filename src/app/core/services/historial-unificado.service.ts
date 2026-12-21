import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from './supabase.client';

export type TipoPersonaHistorial = 'socio' | 'inquilino';
export type OrigenRegistroHistorial = 'ERP' | 'HISTORICO';
export type FiltroOrigenHistorial = 'todos' | 'erp' | 'historico';

export interface ConceptoHistorialUnificado {
  concepto: string;
  periodo_anio: number | null;
  periodo_mes: number | null;
  monto: number;
  metodo_pago: string | null;
  referencia_bancaria: string | null;
}

export interface RegistroHistorialUnificado {
  uid: string;
  origen: OrigenRegistroHistorial;
  origen_id: number;
  fecha_efectiva: string;
  fecha_registro: string;
  documento_codigo: string;
  talonario_codigo: string | null;
  importe: number;
  monto_saldo_favor_aplicado: number;
  metodo_pago: string;
  referencia_bancaria: string | null;
  estado: string;
  anulado: boolean;
  motivo_anulacion: string | null;
  atribucion_estado: string | null;
  puesto_id: number | null;
  codigo_puesto: string | null;
  pago_erp_vinculado_id: number | null;
  pago_erp_vinculado_codigo: string | null;
  observacion: string | null;
  fuente_documento: string | null;
  version_actual: number;
  pagador_nombre: string | null;
  pagador_dni: string | null;
  conceptos: ConceptoHistorialUnificado[];
}

export interface ContadoresHistorialUnificado {
  erp_vigentes: number;
  erp_anulados: number;
  erp_total: number;
  historicos_total: number;
  historicos_reconocidos: number;
  historicos_conciliados: number;
  historicos_pendientes: number;
  historicos_anulados: number;
  total: number;
}

export interface PersonaHistorialUnificado {
  tipo: TipoPersonaHistorial;
  id: number;
  nombre: string;
  dni: string;
}

export interface HistorialUnificadoRespuesta {
  persona: PersonaHistorialUnificado;
  contadores: ContadoresHistorialUnificado;
  registros: RegistroHistorialUnificado[];
  filtro_origen: FiltroOrigenHistorial;
  limit: number;
  offset: number;
}

/**
 * Proyección pública mínima preparada para FIN-002B.2 + SEC-PUB-001.
 * No se expone ni habilita todavía en /consultas durante FIN-002B.1.
 */
export interface RegistroHistorialPublicoProyeccion {
  origen: OrigenRegistroHistorial;
  fecha_efectiva: string;
  documento_codigo: string;
  talonario_codigo: string | null;
  importe: number;
  estado_publico: 'VIGENTE' | 'ANULADO' | 'RECONOCIDO' | 'CONCILIADO';
  codigo_puesto: string | null;
  atribucion_estado: string | null;
  conceptos: Array<{
    concepto: string;
    periodo_anio: number | null;
    periodo_mes: number | null;
    monto: number;
  }>;
}

export const CONTADORES_VACIOS: ContadoresHistorialUnificado = {
  erp_vigentes: 0,
  erp_anulados: 0,
  erp_total: 0,
  historicos_total: 0,
  historicos_reconocidos: 0,
  historicos_conciliados: 0,
  historicos_pendientes: 0,
  historicos_anulados: 0,
  total: 0,
};

export function etiquetaEstadoHistorial(estado: string, origen: OrigenRegistroHistorial): string {
  if (origen === 'ERP') {
    return estado === 'ANULADO' ? 'Anulado' : 'Vigente';
  }
  switch (estado) {
    case 'RECONOCIDO_FALTANTE':  return 'Ingreso faltante reconocido';
    case 'CONCILIADO_EXISTENTE': return 'Conciliado con ERP';
    case 'REGISTRADO_PENDIENTE': return 'Pendiente de revisión';
    case 'OBSERVADO':            return 'Observado';
    case 'BORRADOR':             return 'Borrador';
    case 'ANULADO':              return 'Anulado';
    default:                     return estado;
  }
}

export function claseBadgeEstadoHistorial(estado: string, origen: OrigenRegistroHistorial): string {
  if (estado === 'ANULADO') {
    return 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300';
  }
  if (origen === 'ERP') {
    return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300';
  }
  switch (estado) {
    case 'RECONOCIDO_FALTANTE':
      return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300';
    case 'CONCILIADO_EXISTENTE':
      return 'bg-sky-100 text-sky-800 dark:bg-sky-900/40 dark:text-sky-300';
    case 'OBSERVADO':
      return 'bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300';
    case 'REGISTRADO_PENDIENTE':
    case 'BORRADOR':
      return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300';
    default:
      return 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-300';
  }
}

export function etiquetaAtribucionHistorial(atribucion: string | null): string {
  switch (atribucion) {
    case 'SIN_PUESTO': return 'Sin puesto asignado';
    case 'AMBIGUA':    return 'Atribución ambigua';
    case 'TERCERO':    return 'Tercero';
    case 'VERIFICADA': return 'Verificada';
    default:           return atribucion ?? '—';
  }
}

@Injectable({ providedIn: 'root' })
export class HistorialUnificadoService {
  private readonly sb = inject(SUPABASE_CLIENT);

  async obtenerHistorial(
    tipo: TipoPersonaHistorial,
    id: number,
    origen: FiltroOrigenHistorial = 'todos',
    limit = 200,
    offset = 0,
  ): Promise<HistorialUnificadoRespuesta> {
    const { data, error } = await this.sb.rpc('rpc_historial_unificado_persona', {
      p_tipo: tipo,
      p_id: id,
      p_origen: origen,
      p_limit: limit,
      p_offset: offset,
    });

    if (error) {
      throw new Error(error.message || 'No se pudo cargar el historial unificado.');
    }

    const raw = data as Partial<HistorialUnificadoRespuesta> | null;
    if (!raw || !raw.persona) {
      throw new Error('Respuesta inválida del historial unificado.');
    }

    const registrosRaw = Array.isArray(raw.registros) ? raw.registros : [];
    const registros: RegistroHistorialUnificado[] = registrosRaw.map((r) => ({
      ...r,
      importe: Number(r.importe ?? 0),
      monto_saldo_favor_aplicado: Number(r.monto_saldo_favor_aplicado ?? 0),
      version_actual: Number(r.version_actual ?? 1),
      conceptos: Array.isArray(r.conceptos)
        ? r.conceptos.map((c) => ({ ...c, monto: Number(c.monto ?? 0) }))
        : [],
    }));

    return {
      persona: raw.persona,
      contadores: { ...CONTADORES_VACIOS, ...(raw.contadores ?? {}) },
      registros,
      filtro_origen: (raw.filtro_origen ?? origen) as FiltroOrigenHistorial,
      limit: Number(raw.limit ?? limit),
      offset: Number(raw.offset ?? offset),
    };
  }
}

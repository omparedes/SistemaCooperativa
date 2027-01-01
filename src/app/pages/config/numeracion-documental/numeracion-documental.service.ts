import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';

export type AlcanceSerie = 'COMUN' | 'SOCIO' | 'INQUILINO' | 'MIXTO';
export type EstadoSerie = 'BORRADOR' | 'ACTIVA' | 'INACTIVA' | 'ARCHIVADA';
export type ReglaEjercicio = 'FECHA_EMISION_SERVIDOR';
export type PoliticaRectificacion = 'CONSERVAR_VINCULO';

export interface SerieConfigItem {
  id: number;
  ejercicio: number;
  serie: string;
  version: number;
  alcance: AlcanceSerie;
  prefijo: string;
  separador: '-' | '/' | '';
  incluir_ejercicio: boolean;
  ancho_correlativo: number;
  correlativo_inicial: number;
  vigencia_desde: string;
  vigencia_hasta: string | null;
  estado: EstadoSerie;
  politica_rectificacion: PoliticaRectificacion;
  es_propuesta_referencial: boolean;
  motivo: string;
  ultimo_correlativo: number;
  proximo_correlativo: number;
  ejemplo_proximo: string;
  tiene_emisiones: boolean;
  created_at: string;
}

export interface EventoNumeracion {
  id: number;
  entidad: string;
  registro: number | null;
  accion: string;
  detalle: Record<string, unknown>;
  evidencia: string;
  registrado_at: string;
}

export interface PanelNumeracion {
  habilitado: boolean;
  instalada?: boolean;
  primera_activacion_at?: string | null;
  suspendida_post_activacion?: boolean;
  preparada?: boolean;
  vigente_hoy?: boolean;
  habilitada_efectiva?: boolean;
  regla_ejercicio: ReglaEjercicio;
  revision: number;
  updated_at: string;
  fecha_lima: string;
  ultimo_rib_seq_observado: number | null;
  ejercicios: number[];
  series: SerieConfigItem[];
  eventos: EventoNumeracion[];
}

export interface GuardarSeriePayload {
  ejercicio: number;
  serie: string;
  alcance: AlcanceSerie;
  prefijo: string;
  separador: '-' | '/' | '';
  incluir_ejercicio: boolean;
  ancho_correlativo: number;
  correlativo_inicial: number;
  vigencia_desde: string;
  vigencia_hasta: string | null;
  politica_rectificacion: PoliticaRectificacion;
  motivo: string;
}

export interface VistaPreviaResultado {
  ejemplo: string;
  correlativo_consumido: boolean;
  maximo_correlativo: number;
}

/**
 * Vista previa pura en memoria (no consume correlativos ni llama a la BD).
 * Replica exactamente la validación de `fin006_privado.formatear_identificador`.
 */
export function previsualizarFormatoLocal(params: {
  prefijo: string;
  separador: '-' | '/' | '';
  incluir_ejercicio: boolean;
  ejercicio: number;
  ancho_correlativo: number;
  correlativo_inicial: number;
}): { ok: true; ejemplo: string; maximo: number } | { ok: false; error: string } {
  const prefijo = (params.prefijo ?? '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,12}$/.test(prefijo)) {
    return { ok: false, error: 'El prefijo debe contener entre 1 y 12 caracteres alfanuméricos (A-Z, 0-9).' };
  }
  const separador = params.separador;
  if (separador !== '-' && separador !== '/' && separador !== '') {
    return { ok: false, error: 'Separador inválido. Use "-", "/" o sin separador.' };
  }
  const ancho = Math.trunc(Number(params.ancho_correlativo));
  if (!Number.isFinite(ancho) || ancho < 4 || ancho > 9) {
    return { ok: false, error: 'El ancho del correlativo debe estar entre 4 y 9 dígitos.' };
  }
  const correlativo = Math.trunc(Number(params.correlativo_inicial));
  if (!Number.isFinite(correlativo) || correlativo < 1) {
    return { ok: false, error: 'El correlativo inicial debe ser mayor o igual a 1.' };
  }
  const maximo = 999999999;
  if (correlativo > maximo) {
    return {
      ok: false,
      error: `Agotamiento de ancho documental: ${correlativo} excede el máximo absoluto ${maximo}.`,
    };
  }
  const num = String(correlativo).padStart(ancho, '0');
  const ejemplo = params.incluir_ejercicio
    ? `${prefijo}${separador}${Math.trunc(params.ejercicio)}${separador}${num}`
    : `${prefijo}${separador}${num}`;
  return { ok: true, ejemplo, maximo };
}

@Injectable({ providedIn: 'root' })
export class NumeracionDocumentalService {
  private readonly db = inject(SUPABASE_CLIENT);

  private async llamar<T>(accion: string, datos: object = {}, solicitud?: string): Promise<T> {
    const { data, error } = await this.db.rpc('rpc_numeracion_documental', {
      p_accion: accion,
      p_datos: datos,
      p_solicitud: solicitud ?? null,
    });
    if (error) {
      throw new Error(error.message || 'Error al ejecutar operación de numeración documental.');
    }
    return data as T;
  }

  obtenerPanel(): Promise<PanelNumeracion> {
    return this.llamar<PanelNumeracion>('panel');
  }

  previsualizarServidor(params: {
    ejercicio: number;
    prefijo: string;
    separador: '-' | '/' | '';
    incluir_ejercicio: boolean;
    ancho_correlativo: number;
    correlativo_inicial: number;
  }): Promise<VistaPreviaResultado> {
    return this.llamar<VistaPreviaResultado>('vista_previa', params);
  }

  guardarSerie(payload: GuardarSeriePayload, solicitud?: string): Promise<{ id: number; version: number; estado: EstadoSerie }> {
    return this.llamar('guardar_serie', payload, solicitud);
  }

  cambiarEstadoSerie(id: number, estado: 'ACTIVA' | 'INACTIVA' | 'ARCHIVADA', motivo: string, solicitud?: string): Promise<{ id: number; estado: EstadoSerie }> {
    return this.llamar('cambiar_estado_serie', { id, estado, motivo }, solicitud);
  }

  toggleControl(habilitado: boolean, regla_ejercicio: ReglaEjercicio, motivo: string, solicitud?: string): Promise<{ habilitado: boolean; regla_ejercicio: ReglaEjercicio }> {
    return this.llamar('toggle_control', { habilitado, regla_ejercicio, motivo }, solicitud);
  }
}

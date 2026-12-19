import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';

export type Tipo = 'INGRESO' | 'EGRESO' | 'BANCO';
export type Estado = 'PENDIENTE' | 'OBSERVADO' | 'CONTRASTE' | 'ANULADO';
export type Moneda = 'PEN' | 'USD';

export interface DatosDocumento {
  referencia: string | null;
  ubicacion_fuente: string | null;
  medio: string | null;
  evidencia: string | null;
  observaciones: string | null;
  subcategoria: string | null;
  beneficiario: string | null;
  tipo_respaldo: string | null;
  procedencia: string | null;
  referencia_bancaria: string | null;
  operacion: string | null;
}

export interface Captura extends DatosDocumento {
  tipo: Tipo;
  fecha: string;
  periodo: string;
  importe: number | null;
  moneda: Moneda;
  concepto_id: number | null;
  categoria_id: number | null;
  cuenta_id: number | null;
  cuenta_destino_id: number | null;
  clasificacion: string;
  descripcion: string;
  fuente: string;
  folio_fisico: boolean;
}

export type CategoriaReferencia = 'OPERACION_FINANCIERA' | 'DOCUMENTO_HISTORICO' | 'REGULARIZACION_INFORMATIVA'
  | 'TRASLADO_INTERNO' | 'RECAUDACION_DEPOSITADA' | 'MOVIMIENTO_BANCARIO' | 'APLICACION_SALDO'
  | 'SIN_ENTRADA_MONETARIA' | 'ABONO_TARJETA';
export type Vigencia = 'VIGENTE' | 'MODIFICADA' | 'ANULADA' | 'NO_DISPONIBLE';

export interface ReferenciaErp {
  origen: string;
  id: number;
  fecha: string;
  importe: number;
  moneda: Moneda;
  referencia: string | null;
  descripcion: string | null;
  anulado: boolean;
  categoria_referencia: CategoriaReferencia;
  naturaleza: string;
  referencia_alterna?: string | null;
  saldo_aplicado: number | null;
  coincidencia?: 'REFERENCIA' | 'REFERENCIA_FECHA_IMPORTE' | 'FECHA_E_IMPORTE';
}

export interface Documento extends Omit<Captura, keyof DatosDocumento | 'folio_fisico' | 'importe'> {
  id: number;
  importe: number;
  estado: Estado;
  version: number;
  digitado_at: string;
  operador: string;
  concepto: string | null;
  categoria: string | null;
  cuenta: string | null;
  cuenta_destino: string | null;
  contraste: ReferenciaErp | null;
  vigencia_contraste: Vigencia | null;
  posible_faltante: boolean;
  datos: DatosDocumento;
  coincidencias?: number;
  idempotente?: boolean;
}

export interface Catalogos {
  habilitado: boolean;
  rol: 'Administrador' | 'Caja';
  conceptos: Array<{ id: number; nombre: string }>;
  categorias: Array<{ id: number; nombre: string }>;
  cuentas: Array<{ id: number; nombre: string; moneda: Moneda }>;
}

export interface Filtros {
  desde: string;
  hasta: string;
  tipo: Tipo | null;
  estado: Estado | null;
  busqueda: string;
}

export interface Resultado {
  total: number;
  items: Documento[];
  resumen: Array<{ tipo: Tipo; clasificacion: string; moneda: Moneda; estado: Estado; cantidad: number;
    importe_documental: number; por_revisar: number; documental_contrastado: number;
    posibles_faltantes: number; contrastes_con_diferencia: number }>;
  erp: Array<{ moneda: Moneda; operaciones_erp: number; importe_erp: number;
    categoria_referencia: CategoriaReferencia; vigencia: Vigencia }>;
  avance: Array<{ dia: string; mes: string; operador_id: string; operador: string; tipo: Tipo; estado: Estado; cantidad: number }>;
}

export interface Detalle {
  documento: Documento;
  indicios: ReferenciaErp[];
  versiones: Array<{ version: number; evento: string; motivo: string; operador: string | null; registrado_at: string }>;
}

@Injectable({ providedIn: 'root' })
export class OperacionesHistoricasService {
  private readonly db = inject(SUPABASE_CLIENT);

  catalogos(): Promise<Catalogos> {
    return this.consulta('rpc_hd_catalogos', {});
  }

  listar(filtros: Filtros, limite = 50, offset = 0): Promise<Resultado> {
    return this.consulta('rpc_hd_consultar', {
      p_desde: filtros.desde, p_hasta: filtros.hasta, p_tipo: filtros.tipo, p_estado: filtros.estado,
      p_busqueda: filtros.busqueda || null, p_limite: limite, p_offset: offset,
    });
  }

  guardar(captura: Captura, control: { solicitud: string } | { id: number; version: number; motivo: string }): Promise<Documento> {
    return this.consulta('rpc_hd_guardar', {
      p_doc: { ...captura, periodo: captura.periodo + '-01' },
      ...('solicitud' in control ? { p_solicitud: control.solicitud }
        : { p_id: control.id, p_version: control.version, p_motivo: control.motivo }),
    });
  }

  detalle(id: number): Promise<Detalle> {
    return this.consulta('rpc_hd_detalle', { p_id: id });
  }

  revisar(documento: Documento, estado: Estado, motivo: string, posibleFaltante: boolean, referencia?: { origen: string; id: number }): Promise<Documento> {
    return this.consulta('rpc_hd_revisar', {
      p_id: documento.id, p_version: documento.version, p_estado: estado, p_motivo: motivo,
      p_origen: referencia?.origen ?? null, p_erp_id: referencia?.id ?? null, p_posible_faltante: posibleFaltante,
    });
  }

  private async consulta<T>(funcion: string, args: object): Promise<T> {
    const { data, error } = await this.db.rpc(funcion, args).abortSignal(AbortSignal.timeout(20_000));
    if (error) throw new Error(error.message, { cause: error });
    return data as T;
  }
}

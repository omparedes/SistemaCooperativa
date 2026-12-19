export type TipoPagadorHistorico = 'socio' | 'inquilino' | 'tercero';

export type EstadoReciboHistorico =
  | 'BORRADOR'
  | 'REGISTRADO_PENDIENTE'
  | 'OBSERVADO'
  | 'CONCILIADO_EXISTENTE'
  | 'RECONOCIDO_FALTANTE'
  | 'ANULADO';

export type AtribucionEstado = 'VERIFICADA' | 'AMBIGUA' | 'SIN_PUESTO' | 'TERCERO';

export interface TalonarioHistorico {
  id: number;
  codigo_talonario: string;
  serie: string;
  ambito_numeracion: string;
  tipo_pagador_objetivo: string;
  fecha_inicio_habilitada: string;
  fecha_corte_real: string | null;
  rango_desde: number | null;
  rango_hasta: number | null;
  operador_asignado_id: string | null;
  operador_asignado_nombre: string | null;
  activo: boolean;
  observacion: string | null;
  total_registrados: number;
  capacidad_esperada?: number | null;
  total_anulados?: number;
  total_pendientes_revision?: number;
  ultimo_numero_fisico: string | null;
}

export interface LineaReciboHistorico {
  concepto_id: number | null;
  concepto_descripcion: string;
  periodo_anio: number | null;
  periodo_mes: number | null;
  monto: number;
  metodo_pago: 'Efectivo' | 'Transferencia';
  referencia_bancaria: string | null;
  observacion: string | null;
}

export type MetodoRegularizacion = 'Efectivo' | 'Transferencia' | 'Mixto' | 'Otro';

export interface RegularizacionTarjetas {
  periodo: string;
  descripcion: string;
  importe_documental: number | null;
  metodo_pago: MetodoRegularizacion | null;
  evidencia: string | null;
}

export interface RegularizacionReporte {
  periodo: string;
  fecha_recibo: string;
  talonario: string;
  numero_fisico: string;
  estado: EstadoReciboHistorico;
  descripcion: string;
  importe_documental: number;
  metodo_pago: MetodoRegularizacion | null;
}

export interface ReciboHistoricoResumen {
  id: number;
  talonario_id: number;
  codigo_talonario: string;
  serie_fisica: string;
  numero_fisico: string;
  fecha_recibo: string;
  fecha_digitacion: string;
  digitado_at: string;
  digitado_por: string;
  operador_nombre: string | null;
  tipo_pagador: TipoPagadorHistorico;
  socio_id: number | null;
  inquilino_id: number | null;
  tercero_nombre?: string | null;
  puesto_id?: number | null;
  pagador_nombre: string | null;
  numero_puesto: string | null;
  atribucion_estado: AtribucionEstado;
  estado: EstadoReciboHistorico;
  total_general: number;
  regularizacion_tarjetas?: RegularizacionTarjetas | null;
  excepcion_fecha?: boolean;
  excepcion_motivo?: string | null;
  subtotal_efectivo: number;
  subtotal_transferencia: number;
  transferencia_sin_referencia: boolean;
  pago_erp_vinculado_id: number | null;
  saldo_inicial_cubierto: boolean;
  enlace_erp_invalido?: boolean;
  version_actual: number;
  updated_at: string;
}

export interface ListarRecibosResponse {
  items: ReciboHistoricoResumen[];
  total_count: number;
}

export interface CandidatoErpItem {
  pago_id: number;
  codigo_transaccion: string;
  fecha_lima: string;
  monto_total: number;
  metodo_pago: string;
  comprobante: string | null;
  observacion: string | null;
  anulado: boolean;
  ya_vinculado?: boolean;
  confianza: string;
}

export interface CandidatosErpResponse {
  duplicados_historicos: Array<{
    id: number;
    talonario_id: number;
    serie_fisica: string;
    numero_fisico: string;
    fecha_recibo: string;
    total_general: number;
    estado: EstadoReciboHistorico;
    tipo_coincidencia: string;
  }>;
  candidatos_erp: CandidatoErpItem[];
}

export interface PanelAvanceResponse {
  fecha_desde_efectiva: string | null;
  fecha_hasta_efectiva: string | null;
  cobertura_meta: 'EXACTA' | 'SUMA_TALONARIOS' | 'SIN_META';
  total_documentos: number;
  recibos_individuales?: number;
  regularizaciones_tarjetas?: number;
  conciliados: number;
  reconocidos_faltantes: number;
  pendientes_revision: number;
  observados: number;
  anulados: number;
  cantidad_esperada: number | null;
  faltantes_para_meta: number | null;
  porcentaje_captura: number | null;
  excede_esperado: boolean;
  monto_reconocido_faltante: number;
  monto_provisional_pendiente: number;
  monto_conciliado_existente: number;
  monto_cierre_referencia: number | null;
  por_estado: Array<{ estado: EstadoReciboHistorico; cantidad: number; monto: number }>;
  por_operador: Array<{ digitado_por: string; operador_nombre: string; cantidad: number }>;
  por_talonario?: Array<{ talonario_id: number; codigo_talonario: string; serie: string; cantidad: number }>;
  faltantes_estado: 'SIN_TALONARIO' | 'SIN_RANGO' | 'NO_DETERMINADO_ALFANUMERICO' | 'CALCULADO';
  faltantes_numeracion: number[];
}

export interface ReporteIngresosHistoricosResponse {
  alcance: 'CONSOLIDADO_GLOBAL' | 'TALONARIO_FISICO';
  desde: string;
  hasta: string;
  digital_erp: { total: number; efectivo: number; transferencia: number; cantidad: number; solo_saldo_favor_cnt?: number } | null;
  historico_reconocido_faltante: { total: number; efectivo: number; transferencia: number; cantidad: number };
  historico_provisional_pendiente: { total: number; cantidad: number };
  historico_observado?: { total: number; cantidad: number };
  historico_conciliado_sin_duplicar: { total: number; cantidad: number };
  conciliados_con_enlace_invalido?: number;
  consolidado_verificado: number | null;
  regularizaciones_tarjetas?: RegularizacionReporte[];
  alcance_cierre_comparable?: boolean;
  monto_cierre_referencia: number | null;
  diferencia_vs_cierre: number | null;
  por_fecha: Array<{
    fecha: string;
    digital_erp: number | null;
    historico_reconocido_faltante: number;
    historico_provisional_pendiente: number;
    consolidado_verificado: number | null;
  }>;
  por_concepto: Array<{
    concepto: string;
    metodo_pago: string;
    monto_reconocido: number;
    monto_provisional: number;
  }>;
}

export interface PersonaCatalogoItem {
  id: number;
  tipo: 'socio' | 'inquilino';
  nombre: string;
  dni?: string | null;
  estado?: string | null;
  inactivo?: boolean;
}

export interface PuestoCatalogoItem {
  id: number;
  codigo_puesto: string;
}

export interface ConceptoCatalogoItem {
  id: number;
  nombre: string;
}

export function sugerirSiguienteNumeroFisico(ultimo: string | null | undefined): string {
  if (!ultimo) return '';
  const m = /^(.*?)(\d+)$/.exec(ultimo.trim());
  if (!m) return '';
  const prefijo = m[1];
  const digitos = m[2];
  const siguiente = String(Number(digitos) + 1).padStart(digitos.length, '0');
  return `${prefijo}${siguiente}`;
}

export function calcularResumenLineas(lineas: LineaReciboHistorico[]): {
  total: number;
  efectivo: number;
  transferencia: number;
  transferenciaSinReferencia: boolean;
} {
  let ef = 0;
  let tr = 0;
  let sinRef = false;
  for (const l of lineas) {
    const m = Math.round(Number(l.monto || 0) * 100) / 100;
    if (m <= 0) continue;
    if (l.metodo_pago === 'Efectivo') {
      ef = Math.round((ef + m) * 100) / 100;
    } else {
      tr = Math.round((tr + m) * 100) / 100;
      if (!l.referencia_bancaria || !l.referencia_bancaria.trim()) {
        sinRef = true;
      }
    }
  }
  return {
    total: Math.round((ef + tr) * 100) / 100,
    efectivo: ef,
    transferencia: tr,
    transferenciaSinReferencia: sinRef,
  };
}

import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';

export interface Fuente {
  mes: number;
  fuente: string;
  origen: string;
  naturaleza: string;
  estado: string;
  moneda: string;
  cantidad: number;
  importe: number;
  diferencias: number;
}

export interface Avance {
  mes: number;
  total_folios: number;
  folios_individuales: number;
  folios_regularizacion: number;
  borradores: number;
  anulados: number;
  vigentes: number;
  conciliados_vigentes: number;
  revisados_vigentes: number;
  revisiones_desactualizadas: number;
  pendientes: number;
  esperado: number | null;
  folios_comparados: number | null;
  meta_ambito: string | null;
  talonarios_meta: number | null;
  importe_cierre: number | null;
  importe_legado_alcance_desconocido: number | null;
  diferencia_importe: number | null;
  diferencia_cantidad: number | null;
  avance_digitacion: number | null;
  avance_revision: number | null;
}

export interface Panel {
  meses: Avance[];
  fuentes: Fuente[];
  fechas: Array<{ fuente: string; origen: string; estado: string; mes_efectivo: string; mes_digitacion: string | null;
    periodo: string | null; cantidad: number }>;
  metas: Array<{ mes: number; talonario_id: number | null; codigo_talonario: string | null;
    cantidad_esperada: number; monto_cierre_referencia: number | null;
    fuente_confirmacion: string; confirmado_por: string; fecha_confirmacion: string; observacion: string | null }>;
  referencias: Array<Pick<Referencia, 'mes' | 'fuente' | 'moneda' | 'alcance' | 'documento' | 'importe' |
    'esperado' | 'version' | 'base_folios'>>;
}

export interface Diferencia extends Omit<Fuente, 'mes' | 'cantidad' | 'diferencias'> {
  id: number;
  fecha: string;
  digitacion: string | null;
  periodo: string | null;
  referencia: string | null;
  diferencia: string;
}

export interface Referencia {
  clave: string | null;
  version: number;
  mes: number;
  fuente: string;
  moneda: string;
  alcance: string;
  completo: boolean;
  base_folios: 'TODOS_LOS_FOLIOS' | 'SOLO_INDIVIDUALES' | null;
  documento: string;
  importe: number | null;
  esperado: number | null;
  observacion: string | null;
  evidencia: string;
  actor?: string;
  registrado_at?: string;
}

export interface Grupo {
  grupo: string;
  confianza: string;
  estado: string;
  version: number;
  desactualizado: boolean;
  cantidad: number;
  motivo: string;
  agrupacion_vigente: boolean;
  relacionados: GrupoRelacionado[];
}

export interface GrupoRelacionado {
  grupo: string;
  vigente: boolean;
  version: number;
  pagos_compartidos: number[];
}

export interface Pago {
  id: number;
  codigo: string | null;
  ausente?: boolean;
  pagador: string | null;
  identidad: string;
  puesto: string | null;
  metodo: string | null;
  origen: string;
  fecha_efectiva: string;
  fecha_creacion: string;
  anulado: string | null;
  moneda: string;
  importe: number;
  saldo_aplicado: number | null;
  excedente: number | null;
  referencia: string | null;
  observacion: string | null;
  version_actual: number | null;
  lineas: Array<{ id: number; concepto: string | null; anio: number | null; mes: number | null;
    importe_aplicado: number; importe_deuda: number | null; anulado: string | null; version_sustituta: number | null }> | null;
  folios: Array<{ talonario: string; serie: string; folio: string; fecha: string; estado: string; version: number }> | null;
  versiones: Array<{ version: number; evento: string; fecha: string }> | null;
  reversiones: Array<{ codigo: string; anulado: string | null }> | null;
}

export interface Revision {
  version: number;
  estado: string;
  observacion: string;
  evidencia: string | null;
  actor: string;
  registrado_at: string;
  ids_activos: number[];
  pagos_observados: Pago[];
}

export interface Expediente extends Omit<Grupo, 'cantidad'> {
  huella: string;
  ids_activos: number[];
  pagos: Pago[];
  historial: Revision[];
}

@Injectable({ providedIn: 'root' })
export class ConciliacionHistoricaService {
  private readonly db = inject(SUPABASE_CLIENT);

  async consultar<T>(accion: string, datos: object = {}): Promise<T> {
    const timeout = AbortSignal.timeout(15_000);
    const { data, error } = await this.db.rpc('rpc_conciliacion_historica', {
      p_accion: accion,
      p_datos: datos,
    }).abortSignal(timeout);
    if (timeout.aborted) throw new Error('La consulta superó 15 segundos. Reduzca el período e inténtelo de nuevo.');
    if (error) {
      if (['22023', '40001', '42501', '55000', 'P0002'].includes(error.code)) {
        throw new Error(error.message);
      }
      if (error.code === 'PGRST202') throw new Error('El módulo no está disponible en este servidor.');
      if (error.code === '57014') throw new Error('El servidor alcanzó su límite de consulta. Pruebe con un solo mes.');
      if (/fetch|network/i.test(error.message)) throw new Error('Compruebe la conexión e inténtelo de nuevo.');
      throw new Error('El servidor no pudo completar la consulta. Inténtelo de nuevo.');
    }
    return data as T;
  }
}

import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';

export type Moneda = 'PEN' | 'USD';
export type Ubicacion = 'BANCO' | 'BOVEDA';
export type Escritura = 'apertura' | 'entregar' | 'recibir' | 'reversar' | 'arqueo' | 'justificar';
export type Consulta = 'panel' | 'movimientos' | 'historial' | 'diferencias' | 'buscar_banco';

interface Persona { id: string; nombre: string }
export interface Cuenta { id: number; nombre: string; moneda: Moneda }
export interface Arqueo {
  id: number;
  moneda: Moneda;
  esperado: number;
  contado: number;
  diferencia: number;
  registrado_at: string;
  responsable: string;
  observacion: string | null;
  justificacion?: string | null;
  evidencia_justificacion?: string | null;
}
export interface Saldo {
  moneda: Moneda;
  inicial: number | null;
  fecha_apertura: string | null;
  evidencia_apertura: string | null;
  saldo: number | null;
  entradas: number;
  salidas: number;
  transito: number;
  pendientes: number;
  diferencias: number;
  ultimo_arqueo: Arqueo | null;
}
export interface Panel {
  habilitado: boolean;
  caja_habilitada: false;
  actor: string;
  saldos: Saldo[];
  cuentas: Cuenta[];
  custodios: Persona[];
  responsables: Persona[];
}
export interface Movimiento {
  id: number;
  moneda: Moneda;
  importe: number;
  origen: Ubicacion;
  destino: Ubicacion;
  fecha: string;
  registrado_at: string;
  recibido_at: string | null;
  cuenta_id: number;
  cuenta: string;
  banco_movimiento_id: number | null;
  referencia_bancaria: string | null;
  responsable: string;
  receptor: string;
  nombre_responsable: string | null;
  nombre_receptor: string | null;
  motivo: string;
  evidencia: string;
  observacion: string | null;
  estado: 'EN_TRANSITO' | 'RECIBIDO';
  revierte_id: number | null;
  compensacion_id: number | null;
}
export interface MovimientoBanco {
  id: number;
  tipo: 'Ingreso' | 'Egreso';
  fecha_operacion: string;
  monto: number;
  nro_operacion: string;
  cotejado: boolean;
}
export interface Evento {
  evento: 'ENTREGA' | 'RECEPCION';
  actor: string;
  registrado_at: string;
  evidencia: string;
}
export class SolicitudIncierta extends Error {}

@Injectable({ providedIn: 'root' })
export class BovedaService {
  private readonly db = inject(SUPABASE_CLIENT);

  async consultar<T>(accion: Consulta | Escritura, datos: object = {}, solicitud?: string): Promise<T> {
    const plazo = AbortSignal.timeout(15_000);
    const { data, error, status } = await this.db.rpc('rpc_boveda', {
      p_accion: accion, p_datos: datos, p_solicitud: solicitud ?? null,
    }).abortSignal(plazo);
    if (plazo.aborted || (error && (!error.code || [502, 503, 504].includes(status)))) {
      if (solicitud) throw new SolicitudIncierta('No se confirmó la respuesta. Reintente la misma solicitud.');
      throw new Error('No se recibió respuesta de Bóveda. Intente nuevamente.');
    }
    if (error) throw new Error(error.code === 'PGRST202' ? 'Bóveda no está disponible en este servidor.' : error.message);
    return data as T;
  }
}

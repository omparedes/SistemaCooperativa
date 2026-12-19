import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';
import { errorEscrituraCaja, EscrituraCajaIncierta } from '../../../shared/utils/errores';

export { EscrituraCajaIncierta as SolicitudIncierta };

export type Moneda = 'PEN' | 'USD';
export type Ubicacion = 'BANCO' | 'BOVEDA' | 'CAJA';
export type Escritura = 'apertura' | 'entregar' | 'recibir' | 'reversar' | 'arqueo' | 'justificar' |
  'confirmar_apertura' | 'clasificar_gasto' | 'clasificar_abono' | 'arqueo_caja' |
  'solicitar_contingencia' | 'confirmar_contingencia' | 'rechazar_contingencia';
export type Consulta = 'panel' | 'movimientos' | 'historial' | 'diferencias' | 'buscar_banco' | 'contingencias';
export type FaseCaja = 'INSTALADO' | 'OBSERVACION' | 'PROTECCION' | 'OPERATIVO' | 'SUSPENDIDO';
export type TipoContingencia = 'REASIGNAR' | 'DEVOLVER_ORIGEN';
export type MedioMaterial = 'EFECTIVO' | 'TRANSFERENCIA' | 'OTRO' | 'SIN_DETERMINAR';
export interface EstadoCaja {
  fecha: string;
  moneda: Moneda;
  fuente_preparada: boolean;
  traslados_autorizados: boolean;
  apertura_confirmada: boolean;
  apertura: number | null;
  contado: number | null;
  esperado_anterior: number | null;
  diferencia_apertura: number | null;
  diferencia_arqueo?: number | null;
  disponible: number | null;
  cobros_efectivos: number | null;
  gastos_efectivos: number | null;
  abonos_efectivos: number | null;
  ajustes: number | null;
  traslados_enviados: number | null;
  traslados_recibidos: number | null;
  transito: number | null;
  indeterminados: number;
}

export const indicadoresCaja = (estado: EstadoCaja) => [
  { etiqueta: 'Apertura autorizada', valor: estado.apertura },
  { etiqueta: 'Cobros en efectivo', valor: estado.cobros_efectivos },
  { etiqueta: 'Abonos de tarjeta en efectivo', valor: estado.abonos_efectivos },
  { etiqueta: 'Gastos en efectivo', valor: estado.gastos_efectivos },
  { etiqueta: 'Ajustes autorizados', valor: estado.ajustes },
  { etiqueta: 'Traslados enviados', valor: estado.traslados_enviados },
  { etiqueta: 'Traslados recibidos', valor: estado.traslados_recibidos },
  { etiqueta: 'Efectivo en tránsito', valor: estado.transito },
  { etiqueta: 'Efectivo esperado', valor: estado.disponible },
  { etiqueta: 'Esperado del día anterior', valor: estado.esperado_anterior },
  { etiqueta: 'Diferencia de apertura', valor: estado.diferencia_apertura },
  { etiqueta: 'Efectivo contado en el último arqueo', valor: estado.contado },
  { etiqueta: 'Diferencia de arqueo', valor: estado.diferencia_arqueo ?? null },
];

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
  caja_habilitada: boolean;
  caja_preparada?: boolean;
  caja_fase?: FaseCaja;
  caja_recepcion_habilitada?: boolean;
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
  cuenta_id: number | null;
  cuenta: string | null;
  banco_movimiento_id: number | null;
  referencia_bancaria: string | null;
  responsable: string;
  receptor: string;
  nombre_responsable: string | null;
  nombre_receptor: string | null;
  motivo: string;
  evidencia: string;
  observacion: string | null;
  estado: 'EN_TRANSITO' | 'RECIBIDO' | 'DEVUELTO';
  devuelto_at?: string | null;
  revierte_id: number | null;
  compensacion_id: number | null;
}
export interface Contingencia {
  id: number;
  tipo: TipoContingencia;
  motivo: string;
  evidencia: string;
  solicitante: string;
  nuevo_receptor?: string | null;
  solicitada_at: string;
  confirmante: string | null;
  confirmada_at: string | null;
  evidencia_confirmacion: string | null;
  rechazada_at?: string | null;
  evidencia_rechazo?: string | null;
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
@Injectable({ providedIn: 'root' })
export class BovedaService {
  private readonly db = inject(SUPABASE_CLIENT);

  async estadoCaja(moneda: Moneda, fecha?: string): Promise<EstadoCaja | null> {
    return this.llamar<EstadoCaja>('rpc_caja_boveda', 'estado', { moneda, fecha }, undefined, true);
  }

  async consultar<T>(accion: Consulta | Escritura, datos: object = {}, solicitud?: string): Promise<T> {
    const caja = accion === 'confirmar_apertura' || accion === 'clasificar_gasto' ||
      accion === 'clasificar_abono' || accion === 'arqueo_caja';
    return (await this.llamar<T>(caja ? 'rpc_caja_boveda' : 'rpc_boveda',
      accion === 'arqueo_caja' ? 'arqueo' : accion, datos, solicitud, false)) as T;
  }

  private async llamar<T>(rpc: string, accion: string, datos: object, solicitud: string | undefined,
    permitirAusencia: boolean): Promise<T | null> {
    const plazo = AbortSignal.timeout(15_000);
    const { data, error, status } = await this.db.rpc(rpc, {
      p_accion: accion, p_datos: datos, p_solicitud: solicitud ?? null,
    }).abortSignal(plazo);
    if (error?.code === 'PGRST202' && permitirAusencia) return null;
    if (error?.code === 'PGRST202') throw new Error('El control de efectivo no está disponible en este servidor.');
    if (error && solicitud) throw errorEscrituraCaja(error, status, true);
    if (plazo.aborted && error) {
      throw new Error('No se recibió respuesta de Bóveda. Intente nuevamente.');
    }
    if (error) throw new Error(error.message);
    if (data === null && solicitud) throw new EscrituraCajaIncierta(
      'No se confirmó la respuesta. Reintente la misma solicitud con su clave original.');
    return data as T;
  }
}

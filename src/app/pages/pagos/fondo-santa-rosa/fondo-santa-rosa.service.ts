import { inject, Injectable } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';

export type MonedaFondo = 'PEN' | 'USD';
export type EntidadFondo = 'MOVIMIENTO' | 'RECUENTO' | 'REFERENCIA';

export interface AccesoFondo {
  consultar: boolean;
  registrar: boolean;
  aprobar: boolean;
  habilitado: boolean;
}

export interface CustodiaFondo {
  id: number;
  nombre: string;
  moneda: MonedaFondo;
  medio: 'EFECTIVO' | 'BANCO' | 'OTRO';
  saldo: number | null;
}

export interface PanelFondo {
  fecha_lima: string;
  revision: string;
  custodias: CustodiaFondo[];
  origenes: { id: number; nombre: string }[];
  saldos: { moneda: MonedaFondo; custodias: number; confirmadas: number; saldo: number | null; movimientos: number }[];
}

export interface FilaFondo {
  entidad: EntidadFondo;
  id: number;
  fecha: string;
  registrado_at: string;
  moneda: MonedaFondo;
  custodia: string;
  medio: 'EFECTIVO' | 'BANCO' | 'OTRO';
  tipo: string;
  estado: string;
  importe: number | null;
  efecto: number | null;
  anterior: number | null;
  reconocido: number | null;
  esperado: number | null;
  nuevo: number | null;
  contado: number | null;
  diferencia: number | null;
  origen: string | null;
  responsable: string;
  aprobador: string | null;
  referencia: string;
  concepto: string;
  beneficiario: string | null;
  evidencia: string | null;
  periodo_desde: string | null;
  vinculo: string | null;
}

export interface ResumenFondo {
  periodo: string;
  corte: 'week' | 'month' | 'year';
  moneda: MonedaFondo;
  aperturas: number | null;
  recaudacion: number | null;
  egresos: number | null;
  compensacion_neta: number | null;
  recuentos: number;
  diferencias: number;
  diferencias_indeterminadas: number;
  referencias: number;
  pendientes: number;
}

export interface EventoFondo {
  id: number;
  entidad: string;
  registro: number | null;
  accion: string;
  evidencia: string;
  responsable: string | null;
  registrado_at: string;
}

export class SolicitudFondoIncierta extends Error {}

@Injectable({ providedIn: 'root' })
export class FondoSantaRosaService {
  private readonly db = inject(SUPABASE_CLIENT);

  async acceso(): Promise<AccesoFondo> {
    try {
      return await this.llamar<AccesoFondo>('acceso');
    } catch {
      return { consultar: false, registrar: false, aprobar: false, habilitado: false };
    }
  }

  async llamar<T>(accion: string, datos: object = {}, solicitud?: string): Promise<T> {
    const plazo = AbortSignal.timeout(15_000);
    const { data, error, status } = await this.db.rpc('rpc_fondo_santa_rosa', {
      p_accion: accion, p_datos: datos, p_solicitud: solicitud ?? null,
    }).abortSignal(plazo);
    if (solicitud && (plazo.aborted || status === 0 || status >= 500 || !error && data === null)) {
      throw new SolicitudFondoIncierta('Respuesta sin confirmar. Verifique el historial o reintente con la misma solicitud.');
    }
    if (error) {
      const conocido: Record<string, string> = {
        '23505': 'La referencia o el período ya está documentado. Consulte el historial.',
        '23503': 'La custodia, el origen o la referencia seleccionada no está disponible.',
        '55P03': 'Hay otra operación del fondo en curso. Intente de nuevo.',
        '40001': 'Cambió el estado del fondo durante la solicitud. Intente de nuevo.',
        '40P01': 'Dos solicitudes coincidieron. Intente de nuevo.',
        '57014': 'La consulta excedió el tiempo disponible. Intente de nuevo.',
      };
      throw new Error(conocido[error.code] ?? error.message);
    }
    return data as T;
  }
}

export const fondoSantaRosaGuard: CanActivateFn = async () => {
  const servicio = inject(FondoSantaRosaService);
  const router = inject(Router);
  return (await servicio.acceso()).consultar || router.createUrlTree(['/']);
};

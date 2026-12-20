import { computed, inject, Injectable, signal } from '@angular/core';
import { SUPABASE_CLIENT } from './supabase.client';

export interface CapacidadesBackend {
  caja_estabilizada: boolean;
  ajustes_saldo: boolean;
  gestion_recibos: boolean;
  recibos_historicos?: boolean;
  regularizacion_tarjetas?: boolean;
  operaciones_historicas?: boolean;
  conciliacion_historica?: boolean;
  boveda?: boolean;
  caja_transaccional?: boolean;
  numeracion_documental?: boolean;
  numeracion_documental_instalada?: boolean;
  numeracion_documental_preparada?: boolean;
  numeracion_documental_vigente?: boolean;
  numeracion_documental_admin?: boolean;
}

const CAPACIDADES_POR_DEFECTO: CapacidadesBackend = {
  caja_estabilizada: false,
  ajustes_saldo: false,
  gestion_recibos: false,
  recibos_historicos: false,
};

@Injectable({ providedIn: 'root' })
export class CapacidadesSistemaService {
  private readonly db = inject(SUPABASE_CLIENT);
  private readonly estado = signal<CapacidadesBackend>(CAPACIDADES_POR_DEFECTO);
  private readonly cargado = signal(false);
  private readonly error = signal<string | null>(null);
  private inflight: Promise<CapacidadesBackend> | null = null;

  readonly capacidades = this.estado.asReadonly();
  readonly estaCargado = this.cargado.asReadonly();
  readonly errorCapacidades = this.error.asReadonly();

  readonly cajaEstabilizadaHabilitada = computed(() => this.estado().caja_estabilizada);
  readonly ajustesSaldoHabilitado = computed(() => this.estado().ajustes_saldo);
  readonly gestionRecibosHabilitado = computed(() => this.estado().gestion_recibos);
  readonly recibosHistoricosHabilitado = computed(() => this.estado().recibos_historicos);

  esErrorFuncionAusente(err: unknown): boolean {
    const msg = (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err ?? '')).toLowerCase();
    const code = String((err as { code?: string })?.code ?? '');
    return (
      code === 'PGRST202' ||
      code === '42883' ||
      msg.includes('could not find the function') ||
      msg.includes('does not exist')
    );
  }

  async cargar(forzar = false): Promise<CapacidadesBackend> {
    if (this.cargado() && !forzar) {
      return this.estado();
    }
    if (this.inflight && !forzar) {
      return this.inflight;
    }

    this.inflight = this.consultar();
    try {
      return await this.inflight;
    } finally {
      this.inflight = null;
    }
  }

  private async consultar(): Promise<CapacidadesBackend> {
    this.error.set(null);
    const { data, error } = await this.db.rpc('rpc_capacidades_sistema');
    if (error) {
      const msg = (error.message || '').toLowerCase();
      const code = String((error as { code?: string }).code ?? '');
      // Función ausente en backend previo a 00101: modo degradado explícito sin ocultar errores de permisos/red
      if (code === 'PGRST202' || code === '42883' || msg.includes('could not find the function') || msg.includes('does not exist')) {
        this.estado.set(CAPACIDADES_POR_DEFECTO);
        this.cargado.set(true);
        return CAPACIDADES_POR_DEFECTO;
      }
      this.error.set(error.message || 'No se pudieron consultar las capacidades del servidor.');
      throw new Error(error.message || 'Error de permisos o red al consultar capacidades.');
    }

    const parsed: CapacidadesBackend = {
      caja_estabilizada: Boolean((data as Partial<CapacidadesBackend> | null)?.caja_estabilizada),
      ajustes_saldo: Boolean((data as Partial<CapacidadesBackend> | null)?.ajustes_saldo),
      gestion_recibos: Boolean((data as Partial<CapacidadesBackend> | null)?.gestion_recibos),
      recibos_historicos: Boolean((data as Partial<CapacidadesBackend> | null)?.recibos_historicos),
      ...((data as Partial<CapacidadesBackend> | null)?.regularizacion_tarjetas === true
        ? { regularizacion_tarjetas: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.operaciones_historicas === true
        ? { operaciones_historicas: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.conciliacion_historica === true
        ? { conciliacion_historica: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.boveda === true ? { boveda: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.caja_transaccional === true ? { caja_transaccional: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.numeracion_documental === true ? { numeracion_documental: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.numeracion_documental_instalada === true ? { numeracion_documental_instalada: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.numeracion_documental_preparada === true ? { numeracion_documental_preparada: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.numeracion_documental_vigente === true ? { numeracion_documental_vigente: true } : {}),
      ...((data as Partial<CapacidadesBackend> | null)?.numeracion_documental_admin === true ? { numeracion_documental_admin: true } : {}),
    };
    this.estado.set(parsed);
    this.cargado.set(true);
    return parsed;
  }
}

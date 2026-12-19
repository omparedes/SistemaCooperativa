import { errorEscrituraCaja } from '../../shared/utils/errores';
import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from '../../core/services/supabase.client';
import { AuthService } from '../../core/services/auth.service';
import { construirFechaPagoLimaISO } from '../../shared/utils/fecha-lima.util';
import {
  AjustarSaldoForm,
  AjusteSaldoItem,
  EditarPagoForm,
  ModificarCargoForm,
  NuevoAbonoForm,
  NuevoCargoForm,
  PersonaDetalle,
  PersonaResumen,
  TipoPersona,
} from './cuenta-corriente.model';

@Injectable({ providedIn: 'root' })
export class CuentaCorrienteService {
  private readonly db   = inject(SUPABASE_CLIENT);
  private readonly auth = inject(AuthService);

  // ── Listado ──────────────────────────────────────────────────────────────
  async listarPersonas(): Promise<PersonaResumen[]> {
    const { data, error } = await this.db.rpc('rpc_cc_listar_personas');
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown as PersonaResumen[]).map(p => ({
      ...p,
      saldo_a_favor:   Number(p.saldo_a_favor ?? 0),
      deuda_pendiente: Number(p.deuda_pendiente ?? 0),
    }));
  }

  // ── Detalle ───────────────────────────────────────────────────────────────
  async obtenerDetalle(tipo: TipoPersona, id: number): Promise<PersonaDetalle> {
    const { data, error } = await this.db.rpc('rpc_cc_detalle_persona', {
      p_tipo: tipo,
      p_id:   id,
    });
    if (error) throw new Error(error.message);
    const raw = data as unknown as {
      persona: PersonaResumen;
      deudas:  unknown[];
      pagos:   unknown[];
    };
    // Calcular saldo_pendiente por deuda
    const deudas = ((raw.deudas ?? []) as unknown as {
      id: number; concepto: string; periodo_anio: number; periodo_mes: number;
      monto: number; ya_pagado: number; estado: string;
      fecha_generacion: string; observacion?: string;
    }[]).map(d => ({
      ...d,
      monto:           Number(d.monto),
      ya_pagado:       Number(d.ya_pagado ?? 0),
      saldo_pendiente: Math.round((Number(d.monto) - Number(d.ya_pagado ?? 0)) * 100) / 100,
    }));
    return { persona: raw.persona, deudas, pagos: raw.pagos as PersonaDetalle['pagos'] };
  }

  // ── Cargo nuevo ───────────────────────────────────────────────────────────
  async crearCargo(
    tipo:     TipoPersona,
    personaId: number,
    puestoId:  number | null,
    form:      NuevoCargoForm,
  ): Promise<void> {
    if (!form.concepto_id || form.monto <= 0) {
      throw new Error('Concepto y monto son requeridos.');
    }
    const userId = (await this.db.auth.getUser()).data.user?.id ?? null;
    const payload: Record<string, unknown> = {
      concepto_id:    form.concepto_id,
      periodo_anio:   form.periodo_anio,
      periodo_mes:    form.periodo_mes,
      monto:          form.monto,
      estado:         'Pendiente',
      metodo_calculo: 'Manual',
      fecha_generacion: new Date().toISOString().slice(0, 10),
      observacion:    form.observacion || null,
      created_by:     userId,
    };
    // Origen XOR (chk_montos_origen_xor): puesto_id XOR socio_id XOR inquilino_id
    if (tipo === 'socio') {
      // Para socios, cargos de puesto van a puesto_id si existe, personales a socio_id
      payload[puestoId ? 'puesto_id' : 'socio_id'] = puestoId ?? personaId;
    } else {
      // Para inquilinos, cargos de puesto van a puesto_id si existe, directos a inquilino_id
      payload[puestoId ? 'puesto_id' : 'inquilino_id'] = puestoId ?? personaId;
    }

    const { error } = await this.db.from('montos_por_cobrar').insert(payload);
    if (error) throw new Error(error.message);
  }

  // ── Abono manual ──────────────────────────────────────────────────────────
  async crearAbono(
    tipo:            TipoPersona,
    personaId:       number,
    puestoId:        number | null,
    form:            NuevoAbonoForm,
    expectedSaldo?:  number | null,
    idempotencyKey?: string | null,
    fechaPagoISO?:   string | null,
  ): Promise<{ codigo_transaccion: string; idempotente?: boolean }> {
    if (!form.monto_deuda_id || form.monto <= 0) {
      throw new Error('Selecciona una deuda y un monto válido.');
    }
    const userId = (await this.db.auth.getUser()).data.user?.id ?? null;
    const fechaPago = fechaPagoISO !== undefined
      ? fechaPagoISO
      : (form.fecha_pago ? construirFechaPagoLimaISO(form.fecha_pago) : null);

    const clave = idempotencyKey ?? (
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : null
    );

    const { data, error, status } = await this.db.rpc('rpc_procesar_pago', {
      p_puesto_id:        puestoId,
      p_socio_id:         tipo === 'socio'     ? personaId : null,
      p_inquilino_id:     tipo === 'inquilino' ? personaId : null,
      p_monto_total:      form.monto,
      p_metodo_pago:      form.metodo_pago,
      p_comprobante:      form.comprobante || null,
      p_observacion:      form.observacion || null,
      p_usuario_id:       userId,
      p_distribucion: [{
        monto_id:          form.monto_deuda_id,
        monto_aplicado:    form.monto,
        cubierto_completo: false,
      }],
      p_saldo_utilizado:  0,
      p_fecha_pago:       fechaPago,
      p_idempotency_key:  clave,
      p_expected_saldo:   expectedSaldo ?? null,
      p_es_anticipo_puro: false,
    });
    if (error) throw errorEscrituraCaja(error, status, true);
    return data as unknown as { codigo_transaccion: string; idempotente?: boolean };
  }

  // ── Editar pago (unificado sobre rpc_corregir_recibo_emitido) ─────────────
  async editarPago(
    pago: {
      id: number;
      metodo_pago: 'Efectivo' | 'Transferencia';
      updated_at?: string;
    },
    form: EditarPagoForm,
  ): Promise<void> {
    if (!form.motivo || form.motivo.trim().length < 5) {
      throw new Error('El motivo de corrección es obligatorio (mínimo 5 caracteres).');
    }
    if (!pago.updated_at) {
      throw new Error('Falta la marca de concurrencia (updated_at) del recibo. Recargue la ficha.');
    }
    const fechaPago = form.fecha_pago
      ? construirFechaPagoLimaISO(form.fecha_pago)
      : null;
    const compTrim = form.comprobante.trim();
    const idempotencyKey =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : null;

    const { error, status } = await this.db.rpc('rpc_corregir_recibo_emitido', {
      p_pago_id:             pago.id,
      p_fecha_pago:          fechaPago,
      p_metodo_pago:         pago.metodo_pago,
      p_comprobante:         compTrim || null,
      p_limpiar_comprobante: compTrim === '',
      p_observacion:         null,
      p_motivo:              form.motivo.trim(),
      p_expected_updated_at: pago.updated_at,
      p_idempotency_key:     idempotencyKey,
    });
    if (error) throw errorEscrituraCaja(error, status);
  }

  // ── Modificar cargo ───────────────────────────────────────────────────────
  async modificarCargo(montoId: number, form: ModificarCargoForm, yaPagado: number): Promise<void> {
    if (form.monto <= 0) throw new Error('El monto debe ser mayor a cero.');
    if (form.monto < yaPagado) {
      throw new Error(`El monto no puede ser menor al importe ya pagado (S/ ${yaPagado.toFixed(2)}).`);
    }
    const { error } = await this.db
      .from('montos_por_cobrar')
      .update({ monto: form.monto, observacion: form.observacion || null })
      .eq('id', montoId)
      .is('deleted_at', null);
    if (error) throw new Error(error.message);
  }

  // ── Anular cargo ──────────────────────────────────────────────────────────
  async anularCargo(montoId: number, motivo: string): Promise<void> {
    const userId = (await this.db.auth.getUser()).data.user?.id;
    if (!userId) throw new Error('No autenticado');
    const { error } = await this.db.rpc('rpc_anular_cargo', {
      p_monto_id:   montoId,
      p_motivo:     motivo,
      p_usuario_id: userId,
    });
    if (error) throw new Error(error.message);
  }

  // ── Anular pago ───────────────────────────────────────────────────────────
  async anularPago(pagoId: number, motivo: string): Promise<void> {
    const userId = (await this.db.auth.getUser()).data.user?.id;
    if (!userId) throw new Error('No autenticado');
    const { error, status } = await this.db.rpc('anular_pago', {
      p_pago_id:    pagoId,
      p_motivo:     motivo,
      p_usuario_id: userId,
    });
    if (error) throw errorEscrituraCaja(error, status);
  }

  // ── Ajustes auditados de saldo a favor ────────────────────────────────────
  async listarAjustesSaldo(tipo: TipoPersona, personaId: number): Promise<AjusteSaldoItem[]> {
    const { data, error } = await this.db.rpc('rpc_listar_ajustes_saldo', {
      p_tipo:       tipo,
      p_persona_id: personaId,
    });
    if (error) throw new Error(error.message);
    return ((data ?? []) as unknown as AjusteSaldoItem[]).map(a => ({
      ...a,
      saldo_anterior:   Number(a.saldo_anterior),
      diferencia:       Number(a.diferencia),
      saldo_resultante: Number(a.saldo_resultante),
    }));
  }

  async ajustarSaldoFavor(params: {
    tipo:                TipoPersona;
    personaId:           number;
    form:                AjustarSaldoForm;
    expectedUpdatedAt:   string;
    idempotencyKey:      string;
  }): Promise<{
    ajuste_id: number;
    saldo_anterior: number;
    diferencia: number;
    saldo_resultante: number;
    updated_at?: string;
    idempotente?: boolean;
  }> {
    const { data, error } = await this.db.rpc('rpc_ajustar_saldo_favor', {
      p_tipo:                params.tipo,
      p_persona_id:          params.personaId,
      p_saldo_objetivo:      params.form.saldo_objetivo,
      p_motivo:              params.form.motivo,
      p_referencia:          params.form.referencia.trim() || null,
      p_pago_vinculado_id:   params.form.pago_vinculado_id,
      p_ajuste_revertido_id: params.form.ajuste_revertido_id ?? null,
      p_expected_updated_at: params.expectedUpdatedAt,
      p_idempotency_key:     params.idempotencyKey,
    });
    if (error) throw new Error(error.message);
    return data as unknown as {
      ajuste_id: number;
      saldo_anterior: number;
      diferencia: number;
      saldo_resultante: number;
      updated_at?: string;
      idempotente?: boolean;
    };
  }

  // ── Catálogo de conceptos ─────────────────────────────────────────────────
  async obtenerConceptos(): Promise<{ id: number; nombre: string }[]> {
    const { data, error } = await this.db
      .from('conceptos')
      .select('id, nombre')
      .is('deleted_at', null)
      .eq('activo', true)
      .order('nombre');
    if (error) throw new Error(error.message);
    return (data ?? []) as unknown as { id: number; nombre: string }[];
  }
}

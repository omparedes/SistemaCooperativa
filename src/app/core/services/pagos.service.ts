import { errorEscrituraCaja } from '../../shared/utils/errores';
import { inject, Injectable } from '@angular/core';
import { SUPABASE_CLIENT } from './supabase.client';
import {
  BusquedaResultado,
  DeudaItem,
  LineaFifo,
  MetodoPago,
  PagoHistorial,
  resumirPagoConSaldo,
  TipoPagador,
} from '../../pages/pagos/pago.model';

// ---------------------------------------------------------------------------
// Row shapes from Supabase queries
// ---------------------------------------------------------------------------
interface SocioBusquedaRow {
  id: number;
  dni: string;
  nombres: string;
  apellidos: string;
  titularidad_vigente: Array<{
    fecha_fin: string | null;
    puesto: { id: number; codigo_puesto: string } | null;
  }>;
}

interface InquilinoBusquedaRow {
  id: number;
  dni: string;
  nombres: string;
  apellidos: string;
  arriendo_vigente: Array<{
    fecha_fin: string | null;
    puesto: { id: number; codigo_puesto: string } | null;
  }>;
  almacenes_vigentes: Array<{
    fecha_fin: string | null;
    puesto: { id: number; codigo_puesto: string } | null;
  }>;
}

interface PuestoBusquedaRow {
  id: number;
  codigo_puesto: string;
  titular_vigente: Array<{
    fecha_fin: string | null;
    socio: { id: number; dni: string; nombres: string; apellidos: string } | null;
  }>;
  arriendo_vigente: Array<{
    fecha_fin: string | null;
    inquilino: { id: number; dni: string; nombres: string; apellidos: string } | null;
  }>;
  ocupacion_vigente: Array<{
    fecha_fin: string | null;
    inquilino: { id: number; dni: string; nombres: string; apellidos: string } | null;
  }>;
}

interface PagoHistorialDetalleRow {
  id: number;
  monto_aplicado: number;
  deleted_at: string | null;
  monto_cobrar: {
    monto: number;
    periodo_anio: number;
    periodo_mes: number;
    concepto: { nombre: string } | null;
    puesto: { codigo_puesto: string } | null;
  } | null;
}

interface PagoHistorialRow {
  id: number;
  codigo_transaccion: string;
  fecha_pago: string;
  monto_total: number;
  metodo_pago: string;
  comprobante: string | null;
  deleted_at: string | null;
  motivo_anulacion: string | null;
  puesto: { codigo_puesto: string } | null;
  detalle: PagoHistorialDetalleRow[];
}

// ---------------------------------------------------------------------------

@Injectable({ providedIn: 'root' })
export class PagosService {
  private readonly db = inject(SUPABASE_CLIENT);

  async buscarPagador(q: string): Promise<BusquedaResultado[]> {
    const termino = q.trim().toUpperCase();
    if (!termino) return [];

    const [socioRes, inquilinoRes, puestoRes] = await Promise.all([
      this.db
        .from('socios')
        .select(`
          id, dni, nombres, apellidos,
          titularidad_vigente:historial_titularidad(
            fecha_fin,
            puesto:puestos(id, codigo_puesto)
          )
        `)
        .is('deleted_at', null)
        .is('titularidad_vigente.fecha_fin', null)
        .or(`dni.ilike.%${termino}%,nombres.ilike.%${termino}%,apellidos.ilike.%${termino}%`)
        .limit(8),

      this.db
        .from('inquilinos')
        .select(`
          id, dni, nombres, apellidos,
          arriendo_vigente:historial_arriendos(
            fecha_fin,
            puesto:puestos(id, codigo_puesto)
          ),
          almacenes_vigentes:ocupaciones_almacenes(
            fecha_fin,
            puesto:puestos(id, codigo_puesto)
          )
        `)
        .is('deleted_at', null)
        .is('arriendo_vigente.fecha_fin', null)
        .is('almacenes_vigentes.fecha_fin', null)
        .or(`dni.ilike.%${termino}%,nombres.ilike.%${termino}%,apellidos.ilike.%${termino}%`)
        .limit(8),

      this.db
        .from('puestos')
        .select(`
          id, codigo_puesto,
          titular_vigente:historial_titularidad(
            fecha_fin,
            socio:socios(id, dni, nombres, apellidos)
          ),
          arriendo_vigente:historial_arriendos(
            fecha_fin,
            inquilino:inquilinos(id, dni, nombres, apellidos)
          ),
          ocupacion_vigente:ocupaciones_almacenes(
            fecha_fin,
            inquilino:inquilinos(id, dni, nombres, apellidos)
          )
        `)
        .is('deleted_at', null)
        .is('titular_vigente.fecha_fin', null)
        .is('arriendo_vigente.fecha_fin', null)
        .is('ocupacion_vigente.fecha_fin', null)
        .ilike('codigo_puesto', `%${termino}%`)
        .limit(8),
    ]);

    const resultados: BusquedaResultado[] = [];
    const clavesVistas = new Set<string>();

    for (const row of (socioRes.data ?? []) as unknown as SocioBusquedaRow[]) {
      const puesto = row.titularidad_vigente[0]?.puesto;
      const key = `socio-${row.id}-${puesto?.id ?? 'sin-puesto'}`;
      if (clavesVistas.has(key)) continue;
      clavesVistas.add(key);
      resultados.push(
        this.mapearResultado(
          'socio',
          row.id,
          row.dni,
          row.nombres,
          row.apellidos,
          puesto?.id ?? null,
          puesto?.codigo_puesto ?? '—',
        ),
      );
    }

    for (const row of (inquilinoRes.data ?? []) as unknown as InquilinoBusquedaRow[]) {
      const key = `inquilino-${row.id}`;
      if (clavesVistas.has(key)) continue;
      clavesVistas.add(key);

      const puestoArriendo = row.arriendo_vigente?.[0]?.puesto;
      const almacenes = (row.almacenes_vigentes ?? [])
        .map(a => a.puesto?.codigo_puesto)
        .filter((c): c is string => !!c);

      let puestoId: number | null = null;
      let codigoPuesto = '—';

      if (puestoArriendo) {
        puestoId = puestoArriendo.id;
        codigoPuesto = puestoArriendo.codigo_puesto;
        if (almacenes.length > 0) {
          codigoPuesto += ` (+ Alm: ${almacenes.join(', ')})`;
        }
      } else if (almacenes.length > 0) {
        puestoId = row.almacenes_vigentes?.[0]?.puesto?.id ?? null;
        codigoPuesto = almacenes.join(', ');
      }

      resultados.push(this.mapearResultado('inquilino', row.id, row.dni, row.nombres, row.apellidos, puestoId, codigoPuesto));
    }

    for (const row of (puestoRes.data ?? []) as unknown as PuestoBusquedaRow[]) {
      // 1. Socio titular
      const socio = row.titular_vigente[0]?.socio;
      if (socio) {
        const key = `socio-${socio.id}-${row.id}`;
        if (!clavesVistas.has(key)) {
          clavesVistas.add(key);
          resultados.push(this.mapearResultado('socio', socio.id, socio.dni, socio.nombres, socio.apellidos, row.id, row.codigo_puesto));
        }
      }

      // 2. Inquilino por arriendo de puesto comercial
      const inquilinoArriendo = row.arriendo_vigente[0]?.inquilino;
      if (inquilinoArriendo) {
        const key = `inquilino-${inquilinoArriendo.id}`;
        if (!clavesVistas.has(key)) {
          clavesVistas.add(key);
          resultados.push(this.mapearResultado('inquilino', inquilinoArriendo.id, inquilinoArriendo.dni, inquilinoArriendo.nombres, inquilinoArriendo.apellidos, row.id, row.codigo_puesto));
        }
      }

      // 3. Inquilino por ocupación de almacén o depósito
      const inquilinoAlmacen = row.ocupacion_vigente[0]?.inquilino;
      if (inquilinoAlmacen) {
        const key = `inquilino-${inquilinoAlmacen.id}`;
        if (!clavesVistas.has(key)) {
          clavesVistas.add(key);
          resultados.push(this.mapearResultado('inquilino', inquilinoAlmacen.id, inquilinoAlmacen.dni, inquilinoAlmacen.nombres, inquilinoAlmacen.apellidos, row.id, row.codigo_puesto));
        }
      }
    }

    return resultados.slice(0, 10);
  }

  /**
   * Consolidado de deudas del pagador vía `rpc_caja_cargar_deudas` (00082):
   * cargos personales + puesto principal + todos los almacenes vigentes.
   * Misma fuente canónica que Cuenta Corriente y el Portal Público.
   */
  async cargarDeudasPuesto(puestoId: number | null, personaId?: number, tipo?: 'socio' | 'inquilino'): Promise<DeudaItem[]> {
    const { data, error } = await this.db.rpc('rpc_caja_cargar_deudas', {
      p_puesto_id:  puestoId,
      p_persona_id: personaId ?? null,
      p_tipo:       tipo ?? null,
    });

    if (error) throw new Error(error.message);

    return ((data ?? []) as unknown as DeudaItem[]).map(d => ({
      ...d,
      monto_original:  Number(d.monto_original),
      ya_pagado:       Number(d.ya_pagado),
      saldo_pendiente: Number(d.saldo_pendiente),
    }));
  }

  async obtenerSaldoAFavor(personaId: number, tipo: 'socio' | 'inquilino'): Promise<number> {
    const tabla = tipo === 'socio' ? 'socios' : 'inquilinos';
    const { data, error } = await this.db
      .from(tabla)
      .select('saldo_a_favor')
      .eq('id', personaId)
      .single();
    if (error) throw new Error(error.message);
    return Number((data as { saldo_a_favor: number } | null)?.saldo_a_favor ?? 0);
  }

  async obtenerFlagCobroExactoSaldoNegativo(): Promise<boolean> {
    const { data, error } = await this.db
      .from('parametros_operativos_caja')
      .select('habilitado')
      .eq('clave', 'PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO')
      .maybeSingle();
    if (error || !data) return false;
    return Boolean((data as { habilitado: boolean }).habilitado);
  }

  async procesarPago(params: {
    resultado: BusquedaResultado;
    distribucion: LineaFifo[];
    monto_recibido: number;
    saldo_utilizado?: number;
    metodo_pago: MetodoPago;
    comprobante: string;
    observacion: string;
    fecha_pago?: string | null;
    idempotency_key?: string | null;
    expected_saldo?: number | null;
    es_anticipo_puro?: boolean;
  }): Promise<{
    pago_id: number;
    codigo_transaccion: string;
    fecha_pago?: string;
    created_at?: string;
    requiere_revision?: boolean;
    documento_visible?: string | null;
    ejercicio_documental?: number | null;
    serie_documental?: string | null;
    idempotente?: boolean;
  }> {

    const { data: authData } = await this.db.auth.getUser();
    const userId = authData.user?.id ?? null;

    const saldoUtil = params.saldo_utilizado ?? 0;
    const montoDisponible = Math.round((params.monto_recibido + saldoUtil) * 100) / 100;

    if (montoDisponible <= 0) throw new Error('El monto disponible debe ser mayor a cero');

    const tipoPagador: TipoPagador = params.resultado.tipo;

    const distribucion = params.distribucion
      .filter(l => l.monto_aplicado > 0)
      .map(l => ({
        monto_id:          l.monto_id,
        monto_aplicado:    l.monto_aplicado,
        cubierto_completo: l.cubierto_completo,
      }));

    // Si el pagador no tiene puesto vigente (p. ej. ocupante histórico), tomar el puesto único de las deudas aplicadas
    let puestoPago = params.resultado.puesto_id;
    if (puestoPago == null) {
      const puestosDeuda = Array.from(
        new Set(
          params.distribucion
            .filter(l => l.monto_aplicado > 0 && l.puesto_id != null)
            .map(l => l.puesto_id as number),
        ),
      );
      if (puestosDeuda.length === 1) {
        puestoPago = puestosDeuda[0];
      }
    }

    const { data, error, status } = await this.db.rpc('rpc_procesar_pago', {
      p_puesto_id:       puestoPago,
      p_socio_id:        tipoPagador === 'socio'     ? params.resultado.persona_id : null,
      p_inquilino_id:    tipoPagador === 'inquilino' ? params.resultado.persona_id : null,
      p_monto_total:     params.monto_recibido,
      p_metodo_pago:     params.metodo_pago,
      p_comprobante:     params.comprobante || null,
      p_observacion:     params.observacion || null,
      p_usuario_id:      userId,
      p_distribucion:    distribucion,
      p_saldo_utilizado: saldoUtil,
      p_fecha_pago:       params.fecha_pago ?? null,
      p_idempotency_key:  params.idempotency_key ?? null,
      p_expected_saldo:   params.expected_saldo ?? null,
      p_es_anticipo_puro: params.es_anticipo_puro ?? false,
    });

    if (error) throw errorEscrituraCaja(error, status, true);

    const resultado = data as unknown as {
      pago_id: number;
      codigo_transaccion: string;
      fecha_pago?: string;
      created_at?: string;
      requiere_revision?: boolean;
      documento_visible?: string | null;
      ejercicio_documental?: number | null;
      serie_documental?: string | null;
      idempotente?: boolean;
    };
    return {
      pago_id: resultado.pago_id,
      codigo_transaccion: resultado.codigo_transaccion,
      fecha_pago: resultado.fecha_pago,
      created_at: resultado.created_at,
      requiere_revision: resultado.requiere_revision,
      documento_visible: resultado.documento_visible ?? null,
      ejercicio_documental: resultado.ejercicio_documental ?? null,
      serie_documental: resultado.serie_documental ?? null,
      idempotente: resultado.idempotente,
    };
  }

  // -------------------------------------------------------------------------
  // Historial de pagos por socio o inquilino
  // -------------------------------------------------------------------------
  async obtenerHistorialPorPagador(
    id: number,
    tipo: TipoPagador,
  ): Promise<PagoHistorial[]> {

    const campo = tipo === 'socio' ? 'socio_id' : 'inquilino_id';

    const { data, error } = await this.db
      .from('pagos')
      .select(`
        id, codigo_transaccion, fecha_pago, monto_total, metodo_pago, comprobante,
        deleted_at, motivo_anulacion,
        puesto:puestos(codigo_puesto),
        detalle:detalle_pagos(
          id, monto_aplicado, deleted_at,
          monto_cobrar:montos_por_cobrar(
            monto, periodo_anio, periodo_mes,
            concepto:conceptos(nombre),
            puesto:puestos(codigo_puesto)
          )
        )
      `)
      .eq(campo, id)
      .order('fecha_pago', { ascending: false })
      .limit(100);

    if (error) throw new Error(error.message);

    return ((data ?? []) as unknown as PagoHistorialRow[]).map(r => this.mapearPagoHistorial(r));
  }

  /**
   * Obtiene un pago ERP individual por ID sin depender del límite de 100 filas
   * del listado legado (FIN-A1-03). Si se proporciona `expected`, exige
   * pertenencia al pagador seleccionado.
   */
  async obtenerPagoPorId(
    pagoId: number,
    expected?: { tipo: TipoPagador; id: number },
  ): Promise<PagoHistorial | null> {
    if (!Number.isInteger(pagoId) || pagoId <= 0) return null;
    let query = this.db
      .from('pagos')
      .select(`
        id, codigo_transaccion, fecha_pago, monto_total, metodo_pago, comprobante,
        deleted_at, motivo_anulacion,
        puesto:puestos(codigo_puesto),
        detalle:detalle_pagos(
          id, monto_aplicado, deleted_at,
          monto_cobrar:montos_por_cobrar(
            monto, periodo_anio, periodo_mes,
            concepto:conceptos(nombre),
            puesto:puestos(codigo_puesto)
          )
        )
      `)
      .eq('id', pagoId);

    if (expected) {
      const campo = expected.tipo === 'socio' ? 'socio_id' : 'inquilino_id';
      query = query.eq(campo, expected.id);
    }

    const { data, error } = await query.maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;
    return this.mapearPagoHistorial(data as unknown as PagoHistorialRow);
  }

  private mapearPagoHistorial(r: PagoHistorialRow): PagoHistorial {
    const pagoAnulado = r.deleted_at !== null;
    const detalle = (r.detalle ?? [])
      .filter(d => pagoAnulado || d.deleted_at === null)
      .map(d => ({
        monto_aplicado: Number(d.monto_aplicado),
        concepto:      d.monto_cobrar?.concepto?.nombre ?? 'Concepto eliminado',
        codigo_puesto: d.monto_cobrar?.puesto?.codigo_puesto ?? null,
        periodo_anio:  d.monto_cobrar?.periodo_anio ?? 0,
        periodo_mes:   d.monto_cobrar?.periodo_mes ?? 0,
        monto_original: Number(d.monto_cobrar?.monto ?? d.monto_aplicado),
      }));

    const resumen = resumirPagoConSaldo({
      monto_total: Number(r.monto_total),
      metodo_pago: r.metodo_pago,
      detalle,
    });

    return {
      id: r.id,
      codigo_transaccion: r.codigo_transaccion,
      fecha_pago: r.fecha_pago,
      monto_total: resumen.montoCaja,
      total_aplicado: resumen.totalAplicado,
      saldo_utilizado: resumen.saldoUtilizado,
      metodo_pago: r.metodo_pago as MetodoPago,
      comprobante: r.comprobante,
      codigo_puesto: r.puesto?.codigo_puesto ?? '—',
      anulado: pagoAnulado,
      motivo_anulacion: r.motivo_anulacion,
      deleted_at: r.deleted_at,
      detalle,
    };
  }

  // -------------------------------------------------------------------------
  // Anulación de pago (soft delete vía RPC)
  // -------------------------------------------------------------------------
  async anularPago(pagoId: number, motivo: string): Promise<void> {
    const { data: authData } = await this.db.auth.getUser();
    const userId = authData.user?.id;
    if (!userId) throw new Error('Usuario no autenticado');

    const { error, status } = await this.db.rpc('anular_pago', {
      p_pago_id:    pagoId,
      p_motivo:     motivo,
      p_usuario_id: userId,
    });

    if (error) throw errorEscrituraCaja(error, status);
  }

  // -------------------------------------------------------------------------
  // Realtime: suscripción a nuevos pagos de un pagador concreto
  // Devuelve la función de limpieza para llamar en ngOnDestroy.
  // -------------------------------------------------------------------------
  suscribirCambiosDePagos(
    id: number,
    tipo: TipoPagador,
    onCambio: () => void,
  ): () => void {
    const filtro = `${tipo === 'socio' ? 'socio_id' : 'inquilino_id'}=eq.${id}`;
    const channel = this.db
      .channel(`pagos-${tipo}-${id}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pagos', filter: filtro },
        () => onCambio(),
      )
      .subscribe();

    return () => void this.db.removeChannel(channel);
  }

  private mapearResultado(
    tipo: TipoPagador,
    personaId: number,
    dni: string,
    nombres: string,
    apellidos: string,
    puestoId: number | null,
    codigoPuesto: string,
  ): BusquedaResultado {
    const nombreCompleto = nombres?.trim() ? `${apellidos}, ${nombres}` : apellidos;
    return {
      tipo,
      persona_id: personaId,
      dni,
      nombre_completo: nombreCompleto,
      puesto_id: puestoId,
      codigo_puesto: codigoPuesto,
    };
  }
}

import { inject, Injectable } from '@angular/core';
import { CapacidadesSistemaService } from '../../../core/services/capacidades-sistema.service';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';
import {
  CandidatosErpResponse,
  ConceptoCatalogoItem,
  EstadoReciboHistorico,
  LineaReciboHistorico,
  ListarRecibosResponse,
  PanelAvanceResponse,
  PersonaCatalogoItem,
  PuestoCatalogoItem,
  ReciboHistoricoResumen,
  RegularizacionTarjetas,
  ReporteIngresosHistoricosResponse,
  TalonarioHistorico,
  TipoPagadorHistorico,
} from './recibos-historicos.model';

@Injectable({ providedIn: 'root' })
export class RecibosHistoricosService {
  private readonly db = inject(SUPABASE_CLIENT);
  private readonly capacidades = inject(CapacidadesSistemaService);

  async cargarCapacidadRegularizacion(): Promise<boolean> {
    return (await this.capacidades.cargar()).regularizacion_tarjetas === true;
  }

  async cargarCatalogos(): Promise<{
    conceptos: ConceptoCatalogoItem[];
    personas: PersonaCatalogoItem[];
    puestos: PuestoCatalogoItem[];
  }> {
    const [cRes, sRes, iRes, pRes] = await Promise.all([
      this.db.from('conceptos').select('id, nombre').is('deleted_at', null).order('nombre'),
      this.db.from('socios').select('id, nombres, apellidos, dni, estado, deleted_at').order('apellidos'),
      this.db.from('inquilinos').select('id, nombres, apellidos, dni, deleted_at').order('apellidos'),
      this.db.from('puestos').select('id, codigo_puesto').is('deleted_at', null).order('codigo_puesto'),
    ]);

    if (cRes.error) throw new Error(`Error cargando conceptos: ${cRes.error.message}`);
    if (sRes.error) throw new Error(`Error cargando socios: ${sRes.error.message}`);
    if (iRes.error) throw new Error(`Error cargando inquilinos: ${iRes.error.message}`);
    if (pRes.error) throw new Error(`Error cargando puestos: ${pRes.error.message}`);

    const conceptos = (cRes.data ?? []) as ConceptoCatalogoItem[];
    const socios = ((sRes.data ?? []) as Array<{ id: number; nombres: string; apellidos: string; dni: string | null; estado: string | null; deleted_at: string | null }>).map(s => {
      const inactivo = Boolean(s.deleted_at) || (s.estado !== null && s.estado !== 'Activo');
      return {
        id: s.id,
        tipo: 'socio' as const,
        nombre: `${s.apellidos} ${s.nombres}`.trim() + (inactivo ? ` [${s.deleted_at ? 'Baja' : s.estado}]` : ''),
        dni: s.dni,
        estado: s.estado,
        inactivo,
      };
    });
    const inquilinos = ((iRes.data ?? []) as Array<{ id: number; nombres: string; apellidos: string; dni: string | null; deleted_at: string | null }>).map(i => {
      const inactivo = Boolean(i.deleted_at);
      return {
        id: i.id,
        tipo: 'inquilino' as const,
        nombre: `${i.apellidos} ${i.nombres}`.trim() + (inactivo ? ' [Baja]' : ''),
        dni: i.dni,
        estado: inactivo ? 'Baja' : 'Activo',
        inactivo,
      };
    });
    const puestos = (pRes.data ?? []) as PuestoCatalogoItem[];

    return { conceptos, personas: [...socios, ...inquilinos], puestos };
  }

  async listarTalonarios(): Promise<TalonarioHistorico[]> {
    const { data, error } = await this.db.rpc('rpc_rh_listar_talonarios');
    if (error) throw new Error(error.message);
    return (data ?? []) as TalonarioHistorico[];
  }

  async guardarTalonario(payload: {
    id?: number | null;
    codigo_talonario: string;
    serie: string;
    ambito_numeracion: string;
    tipo_pagador_objetivo: string;
    fecha_inicio_habilitada: string;
    fecha_corte_real: string | null;
    rango_desde: number | null;
    rango_hasta: number | null;
    operador_asignado_id?: string | null;
    activo?: boolean;
    observacion: string | null;
  }): Promise<{ ok: boolean; talonario_id: number }> {
    const { data, error } = await this.db.rpc('rpc_rh_guardar_talonario', {
      p_codigo_talonario: payload.codigo_talonario,
      p_serie: payload.serie,
      p_ambito_numeracion: payload.ambito_numeracion,
      p_tipo_pagador_objetivo: payload.tipo_pagador_objetivo,
      p_fecha_inicio_habilitada: payload.fecha_inicio_habilitada,
      p_fecha_corte_real: payload.fecha_corte_real,
      p_rango_desde: payload.rango_desde,
      p_rango_hasta: payload.rango_hasta,
      p_operador_asignado_id: payload.operador_asignado_id ?? null,
      p_activo: payload.activo ?? true,
      p_observacion: payload.observacion,
      p_id: payload.id ?? null,
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; talonario_id: number };
  }

  async guardarMetaAvance(payload: {
    anio: number;
    mes: number | null;
    talonario_id: number | null;
    cantidad_esperada: number;
    monto_cierre_referencia: number | null;
    fuente_confirmacion: string;
    observacion: string | null;
  }): Promise<{ ok: boolean; meta_id: number }> {
    const { data, error } = await this.db.rpc('rpc_rh_guardar_meta_avance', {
      p_anio: payload.anio,
      p_mes: payload.mes,
      p_talonario_id: payload.talonario_id,
      p_cantidad_esperada: payload.cantidad_esperada,
      p_monto_cierre_referencia: payload.monto_cierre_referencia,
      p_fuente_confirmacion: payload.fuente_confirmacion,
      p_observacion: payload.observacion,
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; meta_id: number };
  }

  async buscarCandidatosErp(params: {
    talonario_id: number | null;
    numero_fisico: string;
    fecha_recibo: string | null;
    tipo_pagador: TipoPagadorHistorico;
    persona_id: number | null;
    puesto_id: number | null;
    monto_total: number | null;
    referencia_bancaria: string | null;
  }): Promise<CandidatosErpResponse> {
    const { data, error } = await this.db.rpc('rpc_rh_buscar_candidatos_erp', {
      p_talonario_id: params.talonario_id,
      p_numero_fisico: params.numero_fisico || null,
      p_fecha_recibo: params.fecha_recibo || null,
      p_tipo_pagador: params.tipo_pagador,
      p_persona_id: params.persona_id,
      p_puesto_id: params.puesto_id,
      p_monto_total: params.monto_total,
      p_referencia_bancaria: params.referencia_bancaria || null,
    });
    if (error) throw new Error(error.message);
    return data as CandidatosErpResponse;
  }

  async registrarRecibo(payload: {
    talonario_id: number;
    numero_fisico: string;
    fecha_recibo: string;
    tipo_pagador: TipoPagadorHistorico;
    socio_id: number | null;
    inquilino_id: number | null;
    tercero_nombre: string | null;
    tercero_documento: string | null;
    puesto_id: number | null;
    lineas: LineaReciboHistorico[];
    fuente_documento: string;
    archivo_caja_fecha: string | null;
    observacion: string | null;
    estado_inicial: EstadoReciboHistorico;
    excepcion_fecha: boolean;
    excepcion_motivo: string | null;
    motivo_anulacion: string | null;
    idempotency_key: string;
  }): Promise<{
    ok: boolean;
    idempotente: boolean;
    recibo_id: number;
    serie_fisica: string;
    numero_fisico: string;
    total_general: number;
    estado: EstadoReciboHistorico;
    atribucion_estado: string;
  }> {
    const { data, error } = await this.db.rpc('rpc_rh_registrar_recibo', {
      p_talonario_id: payload.talonario_id,
      p_numero_fisico: payload.numero_fisico,
      p_fecha_recibo: payload.fecha_recibo,
      p_tipo_pagador: payload.tipo_pagador,
      p_socio_id: payload.socio_id,
      p_inquilino_id: payload.inquilino_id,
      p_tercero_nombre: payload.tercero_nombre,
      p_tercero_documento: payload.tercero_documento,
      p_puesto_id: payload.puesto_id,
      p_lineas: payload.lineas,
      p_fuente_documento: payload.fuente_documento,
      p_archivo_caja_fecha: payload.archivo_caja_fecha,
      p_observacion: payload.observacion,
      p_estado_inicial: payload.estado_inicial,
      p_excepcion_fecha: payload.excepcion_fecha,
      p_excepcion_motivo: payload.excepcion_motivo,
      p_motivo_anulacion: payload.motivo_anulacion,
      p_idempotency_key: payload.idempotency_key,
    });
    if (error) throw new Error(error.message);
    return data as {
      ok: boolean;
      idempotente: boolean;
      recibo_id: number;
      serie_fisica: string;
      numero_fisico: string;
      total_general: number;
      estado: EstadoReciboHistorico;
      atribucion_estado: string;
    };
  }

  async guardarRegularizacion(
    documento: RegularizacionTarjetas & {
      talonario_id: number;
      numero_fisico: string;
      fecha_recibo: string;
      fuente_documento: string;
      observacion: string | null;
      excepcion_fecha: boolean;
      excepcion_motivo: string | null;
      estado_inicial?: EstadoReciboHistorico;
      motivo_anulacion?: string | null;
    },
    control: { clave: string } | { id: number; version: string; motivo: string },
  ): Promise<{
    recibo_id: number; idempotente: boolean; numero_fisico: string; serie_fisica: string;
    estado: EstadoReciboHistorico; atribucion_estado: string; version_actual: number; requiere_nueva_revision: boolean;
  }> {
    const { data, error } = await this.db.rpc('rpc_rh_guardar_regularizacion', {
      p_documento: documento,
      ...('clave' in control
        ? { p_idempotency_key: control.clave }
        : { p_recibo_id: control.id, p_expected_updated_at: control.version, p_motivo: control.motivo }),
    });
    if (error) throw new Error(error.message);
    return data;
  }

  async editarRecibo(payload: {
    recibo_id: number;
    fecha_recibo: string;
    tipo_pagador: TipoPagadorHistorico;
    socio_id: number | null;
    inquilino_id: number | null;
    tercero_nombre: string | null;
    tercero_documento: string | null;
    puesto_id: number | null;
    lineas: LineaReciboHistorico[];
    fuente_documento: string | null;
    archivo_caja_fecha: string | null;
    observacion: string | null;
    motivo: string;
    expected_updated_at: string;
    excepcion_fecha?: boolean;
    excepcion_motivo?: string | null;
  }): Promise<{ ok: boolean; recibo_id: number; version_actual: number; estado: EstadoReciboHistorico; total_general: number; requiere_nueva_revision: boolean }> {
    const { data, error } = await this.db.rpc('rpc_rh_editar_recibo', {
      p_recibo_id: payload.recibo_id,
      p_fecha_recibo: payload.fecha_recibo,
      p_tipo_pagador: payload.tipo_pagador,
      p_socio_id: payload.socio_id,
      p_inquilino_id: payload.inquilino_id,
      p_tercero_nombre: payload.tercero_nombre,
      p_tercero_documento: payload.tercero_documento,
      p_puesto_id: payload.puesto_id,
      p_lineas: payload.lineas,
      p_fuente_documento: payload.fuente_documento,
      p_archivo_caja_fecha: payload.archivo_caja_fecha,
      p_observacion: payload.observacion,
      p_motivo: payload.motivo,
      p_expected_updated_at: payload.expected_updated_at,
      p_excepcion_fecha: payload.excepcion_fecha ?? false,
      p_excepcion_motivo: payload.excepcion_motivo ?? null,
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; recibo_id: number; version_actual: number; estado: EstadoReciboHistorico; total_general: number; requiere_nueva_revision: boolean };
  }

  async listarRecibos(filtros: {
    fecha_desde?: string | null;
    fecha_hasta?: string | null;
    talonario_id?: number | null;
    numero?: string | null;
    estado?: string | null;
    tipo_pagador?: string | null;
    metodo_pago?: string | null;
    texto?: string | null;
    limit?: number;
    offset?: number;
  }): Promise<ListarRecibosResponse> {
    const { data, error } = await this.db.rpc('rpc_rh_listar_recibos', {
      p_fecha_desde: filtros.fecha_desde || null,
      p_fecha_hasta: filtros.fecha_hasta || null,
      p_talonario_id: filtros.talonario_id || null,
      p_numero: filtros.numero || null,
      p_estado: filtros.estado || null,
      p_tipo_pagador: filtros.tipo_pagador || null,
      p_metodo_pago: filtros.metodo_pago || null,
      p_texto: filtros.texto || null,
      p_limit: filtros.limit ?? 50,
      p_offset: filtros.offset ?? 0,
    });
    if (error) throw new Error(error.message);
    const parsed = data as ListarRecibosResponse | null;
    return {
      items: parsed?.items ?? [],
      total_count: Number(parsed?.total_count ?? 0),
    };
  }

  async obtenerDetalle(reciboId: number): Promise<{
    cabecera: ReciboHistoricoResumen & { fuente_documento: string; observacion: string | null; evidencia_conciliacion: string | null };
    detalle: Array<LineaReciboHistorico & { id: number; linea_numero: number }>;
    versiones: Array<{
      id: number;
      version_numero: number;
      tipo_evento: string;
      estado_anterior: string | null;
      estado_nuevo: string;
      motivo: string | null;
      snapshot_antes: Record<string, unknown> | null;
      snapshot_despues: Record<string, unknown> | null;
      actor_nombre: string | null;
      created_at: string;
    }>;
  }> {
    const { data, error } = await this.db.rpc('rpc_rh_obtener_detalle', { p_recibo_id: reciboId });
    if (error) throw new Error(error.message);
    return data as {
      cabecera: ReciboHistoricoResumen & { fuente_documento: string; observacion: string | null; evidencia_conciliacion: string | null };
      detalle: Array<LineaReciboHistorico & { id: number; linea_numero: number }>;
      versiones: Array<{
        id: number;
        version_numero: number;
        tipo_evento: string;
        estado_anterior: string | null;
        estado_nuevo: string;
        motivo: string | null;
        snapshot_antes: Record<string, unknown> | null;
        snapshot_despues: Record<string, unknown> | null;
        actor_nombre: string | null;
        created_at: string;
      }>;
    };
  }

  async revisarEstado(payload: {
    recibo_id: number;
    nuevo_estado: EstadoReciboHistorico;
    motivo: string;
    pago_erp_vinculado_id: number | null;
    saldo_inicial_cubierto: boolean;
    evidencia_conciliacion: string | null;
    expected_updated_at: string;
  }): Promise<{ ok: boolean; estado: EstadoReciboHistorico; version_actual: number }> {
    const { data, error } = await this.db.rpc('rpc_rh_revisar_estado_recibo', {
      p_recibo_id: payload.recibo_id,
      p_nuevo_estado: payload.nuevo_estado,
      p_motivo: payload.motivo,
      p_pago_erp_vinculado_id: payload.pago_erp_vinculado_id,
      p_saldo_inicial_cubierto: payload.saldo_inicial_cubierto,
      p_evidencia_conciliacion: payload.evidencia_conciliacion,
      p_expected_updated_at: payload.expected_updated_at,
    });
    if (error) throw new Error(error.message);
    return data as { ok: boolean; estado: EstadoReciboHistorico; version_actual: number };
  }

  async obtenerPanelAvance(filtros: {
    fecha_desde?: string | null;
    fecha_hasta?: string | null;
    modo_fecha: 'original' | 'digitacion';
    talonario_id?: number | null;
    tipo_pagador?: string | null;
    anio_meta: number;
    mes_meta?: number | null;
  }): Promise<PanelAvanceResponse> {
    const { data, error } = await this.db.rpc('rpc_rh_panel_avance', {
      p_fecha_desde: filtros.fecha_desde || null,
      p_fecha_hasta: filtros.fecha_hasta || null,
      p_modo_fecha: filtros.modo_fecha,
      p_talonario_id: filtros.talonario_id || null,
      p_tipo_pagador: filtros.tipo_pagador || null,
      p_anio_meta: filtros.anio_meta,
      p_mes_meta: filtros.mes_meta ?? null,
    });
    if (error) throw new Error(error.message);
    return data as PanelAvanceResponse;
  }

  async obtenerReporteIngresos(desde: string, hasta: string, talonarioId: number | null): Promise<ReporteIngresosHistoricosResponse> {
    const { data, error } = await this.db.rpc('rpc_rh_reporte_ingresos', {
      p_desde: desde,
      p_hasta: hasta,
      p_talonario_id: talonarioId,
    });
    if (error) throw new Error(error.message);
    return data as ReporteIngresosHistoricosResponse;
  }
}

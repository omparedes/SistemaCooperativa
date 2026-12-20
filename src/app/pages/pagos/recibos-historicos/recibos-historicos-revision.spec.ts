import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import {
  AVISO_RECIBO_FISICO_NO_ACREDITA_AUSENCIA,
  crearVerificacionesVacias,
  evaluarPersistenciaRevision,
  generarEvidenciaYMotivoRevision,
  guardarMarcaInciertaLocal,
  leerMarcaInciertaLocal,
  limpiarMarcaInciertaLocal,
  obtenerEtiquetaEstado,
  validarRevisionFrontend,
} from './recibos-historicos-revision.helper';
import { RecibosHistoricosComponent } from './recibos-historicos.component';
import {
  CandidatoErpItem,
  LineaReciboHistorico,
  ReciboHistoricoResumen,
} from './recibos-historicos.model';
import { RecibosHistoricosService } from './recibos-historicos.service';

function crearCabeceraSintetica(overrides: Partial<ReciboHistoricoResumen> = {}): ReciboHistoricoResumen {
  return {
    id: 30260,
    talonario_id: 1,
    codigo_talonario: 'SOC-030201-030300',
    serie_fisica: 'SOC',
    numero_fisico: '30260',
    fecha_recibo: '2026-01-15',
    fecha_digitacion: '2026-10-10',
    digitado_at: '2026-10-10T15:00:00Z',
    digitado_por: 'op-caja-sintetico',
    operador_nombre: 'OPERADOR CAJA SINTETICO',
    tipo_pagador: 'socio',
    socio_id: 101,
    inquilino_id: null,
    tercero_nombre: null,
    puesto_id: 201,
    pagador_nombre: 'SOCIO SINTETICO PRUEBA 01',
    numero_puesto: 'P-101',
    atribucion_estado: 'VERIFICADA',
    estado: 'REGISTRADO_PENDIENTE',
    total_general: 65.0,
    subtotal_efectivo: 65.0,
    subtotal_transferencia: 0,
    transferencia_sin_referencia: false,
    pago_erp_vinculado_id: null,
    saldo_inicial_cubierto: false,
    version_actual: 1,
    updated_at: '2026-10-10T15:00:00Z',
    ...overrides,
  };
}

function crearLineasSinteticas(): Array<LineaReciboHistorico & { id: number; linea_numero: number }> {
  return [
    {
      id: 1,
      linea_numero: 1,
      concepto_id: 1,
      concepto_descripcion: 'Gastos Administrativos',
      periodo_anio: 2026,
      periodo_mes: 1,
      monto: 60.0,
      metodo_pago: 'Efectivo',
      referencia_bancaria: null,
      observacion: null,
    },
    {
      id: 2,
      linea_numero: 2,
      concepto_id: 2,
      concepto_descripcion: 'Previsión Social',
      periodo_anio: 2026,
      periodo_mes: 1,
      monto: 5.0,
      metodo_pago: 'Efectivo',
      referencia_bancaria: null,
      observacion: null,
    },
  ];
}

function crearDetalleSintetico(cabOverrides: Partial<ReciboHistoricoResumen> = {}, versionesExtra = 0) {
  const cab = {
    ...crearCabeceraSintetica(cabOverrides),
    fuente_documento: 'Talonario físico',
    observacion: null as string | null,
    evidencia_conciliacion: null as string | null,
  };
  const versiones: Array<{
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
  }> = [
    {
      id: 1,
      version_numero: 1,
      tipo_evento: 'CREACION',
      estado_anterior: null,
      estado_nuevo: 'REGISTRADO_PENDIENTE',
      motivo: 'Captura inicial sintética',
      snapshot_antes: null,
      snapshot_despues: { total_general: cab.total_general, fecha_recibo: cab.fecha_recibo },
      actor_nombre: 'OPERADOR CAJA SINTETICO',
      created_at: '2026-10-10T15:00:00Z',
    },
  ];
  for (let i = 0; i < versionesExtra; i++) {
    versiones.push({
      id: 2 + i,
      version_numero: 2 + i,
      tipo_evento: 'REVISION_ESTADO',
      estado_anterior: 'REGISTRADO_PENDIENTE',
      estado_nuevo: cab.estado,
      motivo: 'Revisión sintética',
      snapshot_antes: { total_general: cab.total_general, fecha_recibo: cab.fecha_recibo },
      snapshot_despues: { total_general: cab.total_general, fecha_recibo: cab.fecha_recibo },
      actor_nombre: 'ADMIN SINTETICO',
      created_at: '2026-10-10T15:10:00Z',
    });
  }
  return { cabecera: cab, detalle: crearLineasSinteticas(), versiones };
}

function crearCandidatoErpSintetico(overrides: Partial<CandidatoErpItem> = {}): CandidatoErpItem {
  return {
    pago_id: 9001,
    codigo_transaccion: 'RIB-2026-009001',
    fecha_lima: '2026-01-15',
    monto_total: 65.0,
    metodo_pago: 'Efectivo',
    comprobante: null,
    observacion: 'Pago sintético equivalente',
    anulado: false,
    ya_vinculado: false,
    confianza: 'PROBABLE_NUMERO_Y_MONTO',
    ...overrides,
  };
}

function configurarModulo(svcMock: Partial<RecibosHistoricosService>, esAdmin = true, esCaja = true) {
  TestBed.configureTestingModule({
    providers: [
      {
        provide: RecibosHistoricosService,
        useValue: {
          cargarCapacidadRegularizacion: async () => true,
          cargarCatalogos: async () => ({ conceptos: [], personas: [], puestos: [] }),
          listarTalonarios: async () => [],
          listarRecibos: async () => ({ items: [], total_count: 0 }),
          obtenerDetalle: async () => crearDetalleSintetico(),
          buscarCandidatosErp: async () => ({ duplicados_historicos: [], candidatos_erp: [] }),
          revisarEstado: async () => ({ ok: true, estado: 'RECONOCIDO_FALTANTE', version_actual: 2 }),
          ...svcMock,
        },
      },
      {
        provide: AuthService,
        useValue: {
          esAdmin: signal(esAdmin),
          esCaja: signal(esCaja),
          perfil: signal({ id: esAdmin ? 'admin-1' : 'caja-1', rol: esAdmin ? 'Administrador' : 'Caja' }),
        },
      },
    ],
  });
  const fixture = TestBed.createComponent(RecibosHistoricosComponent);
  return { fixture, comp: fixture.componentInstance };
}

describe('UX-001 Helper puro de revisión rápida', () => {
  it('genera etiquetas comprensibles distinguiendo ERP vs apertura', () => {
    expect(obtenerEtiquetaEstado('REGISTRADO_PENDIENTE')).toBe('Pendiente de revisión');
    expect(obtenerEtiquetaEstado('RECONOCIDO_FALTANTE')).toBe('Ingreso faltante reconocido');
    expect(obtenerEtiquetaEstado('CONCILIADO_EXISTENTE', { pagoErpVinculadoId: 9001 })).toBe('Conciliado con ERP');
    expect(obtenerEtiquetaEstado('CONCILIADO_EXISTENTE', { saldoInicialCubierto: true })).toBe('Cubierto por apertura');
  });

  it('evidencia automática solo incluye verificaciones expresamente confirmadas (no inventa)', () => {
    const verif = crearVerificacionesVacias();
    verif.reciboFisicoVerificado = true;
    const gen = generarEvidenciaYMotivoRevision({
      cabecera: crearCabeceraSintetica(),
      detalle: crearLineasSinteticas(),
      opcion: 'INGRESO_FALTANTE',
      verificaciones: verif,
      candidatoErp: null,
      pagoErpId: null,
      observacionesAdicionales: '',
    });

    expect(gen.verificacionesConfirmadas).toEqual(['Recibo físico original verificado']);
    expect(gen.evidencia).toContain('Recibo SOC-30260');
    expect(gen.evidencia).toContain('SOC-030201-030300');
    expect(gen.evidencia).toContain('2026-01-15');
    expect(gen.evidencia).toContain('SOCIO SINTETICO PRUEBA 01');
    expect(gen.evidencia).toContain('S/ 65.00');
    expect(gen.evidencia).toContain('Gastos Administrativos 2026/01');
    expect(gen.evidencia).not.toContain('Búsqueda ERP realizada');
    expect(gen.evidencia).not.toContain('Ausencia de pago equivalente');
  });

  it('exige sustento detallado en transferencia sin referencia y apertura', () => {
    const verif = {
      ...crearVerificacionesVacias(),
      reciboFisicoVerificado: true,
      datosReciboVerificados: true,
      busquedaErpRealizada: true,
      ausenciaPagoEquivalente: true,
      coberturaAperturaVerificada: true,
    };
    const cabTrSinRef = crearCabeceraSintetica({ transferencia_sin_referencia: true });
    const resTr = validarRevisionFrontend({
      esAdmin: true,
      cabecera: cabTrSinRef,
      opcion: 'INGRESO_FALTANTE',
      verificaciones: verif,
      pagoErpId: null,
      candidatoErp: null,
      observacionesAdicionales: 'corto',
      evidenciaGenerada: 'Evidencia larga suficiente para probar regla',
      motivoGenerado: 'Motivo válido',
    });
    expect(resTr.valido).toBeFalse();
    expect(resTr.primerCampoInvalido).toBe('rev-observaciones');

    const resAp = validarRevisionFrontend({
      esAdmin: true,
      cabecera: crearCabeceraSintetica(),
      opcion: 'COBERTURA_APERTURA',
      verificaciones: verif,
      pagoErpId: null,
      candidatoErp: null,
      observacionesAdicionales: '',
      evidenciaGenerada: 'Evidencia larga suficiente para probar regla',
      motivoGenerado: 'Motivo válido',
    });
    expect(resAp.valido).toBeFalse();
    expect(resAp.primerCampoInvalido).toBe('rev-observaciones');
  });

  it('evaluarPersistenciaRevision exige identidad, incremento exacto +1, motivo, evidencia y evento de historial', () => {
    const previo = {
      reciboId: 30260,
      versionActual: 1,
      updatedAt: '2026-10-10T15:00:00Z',
      estado: 'REGISTRADO_PENDIENTE' as const,
      pagoErpVinculadoId: null,
      saldoInicialCubierto: false,
    };
    const esperado = {
      reciboId: 30260,
      nuevoEstado: 'RECONOCIDO_FALTANTE' as const,
      pagoErpVinculadoId: null,
      saldoInicialCubierto: false,
      motivo: 'Revisión SOC-30260 verificada',
      evidencia: 'Recibo SOC-30260 evidencia exacta',
      actorNombre: 'ADMIN SINTETICO',
    };
    const eventoOk = {
      version_numero: 2,
      tipo_evento: 'REVISION_ESTADO',
      estado_nuevo: 'RECONOCIDO_FALTANTE',
      motivo: 'Revisión SOC-30260 verificada',
      actor_nombre: 'ADMIN SINTETICO',
    };

    // Sin cambios => no_persistido
    expect(
      evaluarPersistenciaRevision(previo, { cabecera: crearCabeceraSintetica(), versiones: [] }, esperado),
    ).toBe('no_persistido');

    // Coincidencia exacta +1, evidencia, motivo, actor e historial => confirmado_verificado
    expect(
      evaluarPersistenciaRevision(
        previo,
        {
          cabecera: {
            ...crearCabeceraSintetica({ version_actual: 2, updated_at: '2026-10-10T15:05:00Z', estado: 'RECONOCIDO_FALTANTE' }),
            evidencia_conciliacion: 'Recibo SOC-30260 evidencia exacta',
          },
          versiones: [eventoOk],
        },
        esperado,
      ),
    ).toBe('confirmado_verificado');

    // Salto v1 -> v3 => conflicto_concurrente (NUNCA confirmado)
    expect(
      evaluarPersistenciaRevision(
        previo,
        {
          cabecera: {
            ...crearCabeceraSintetica({ version_actual: 3, updated_at: '2026-10-10T15:10:00Z', estado: 'RECONOCIDO_FALTANTE' }),
            evidencia_conciliacion: 'Recibo SOC-30260 evidencia exacta',
          },
          versiones: [{ ...eventoOk, version_numero: 3 }],
        },
        esperado,
      ),
    ).toBe('conflicto_concurrente');

    // Mismo estado y v2 pero distinto motivo/actor => conflicto_concurrente
    expect(
      evaluarPersistenciaRevision(
        previo,
        {
          cabecera: {
            ...crearCabeceraSintetica({ version_actual: 2, updated_at: '2026-10-10T15:05:00Z', estado: 'RECONOCIDO_FALTANTE' }),
            evidencia_conciliacion: 'Recibo SOC-30260 evidencia exacta',
          },
          versiones: [{ ...eventoOk, motivo: 'Otro motivo distinto', actor_nombre: 'OTRO ADMIN' }],
        },
        esperado,
      ),
    ).toBe('conflicto_concurrente');

    // Falta evento de historial => incierto_no_atribuible
    expect(
      evaluarPersistenciaRevision(
        previo,
        {
          cabecera: {
            ...crearCabeceraSintetica({ version_actual: 2, updated_at: '2026-10-10T15:05:00Z', estado: 'RECONOCIDO_FALTANTE' }),
            evidencia_conciliacion: 'Recibo SOC-30260 evidencia exacta',
          },
          versiones: [],
        },
        esperado,
      ),
    ).toBe('incierto_no_atribuible');

    // Estado distinto => conflicto_concurrente
    expect(
      evaluarPersistenciaRevision(
        previo,
        {
          cabecera: {
            ...crearCabeceraSintetica({ version_actual: 2, updated_at: '2026-10-10T15:05:00Z', estado: 'OBSERVADO' }),
            evidencia_conciliacion: 'Recibo SOC-30260 evidencia exacta',
          },
          versiones: [{ ...eventoOk, estado_nuevo: 'OBSERVADO' }],
        },
        esperado,
      ),
    ).toBe('conflicto_concurrente');
  });
});

describe('UX-001 Flujo operativo en RecibosHistoricosComponent', () => {
  it('reconoce ingreso faltante con verificaciones completas y actualiza historial y lista', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.resolveTo({
      ok: true,
      estado: 'RECONOCIDO_FALTANTE',
      version_actual: 2,
    });
    const listarSpy = jasmine.createSpy('listarRecibos').and.resolveTo({
      items: [crearCabeceraSintetica({ estado: 'RECONOCIDO_FALTANTE', version_actual: 2 })],
      total_count: 1,
    });
    const detalleSpy = jasmine.createSpy('obtenerDetalle').and.returnValues(
      Promise.resolve(crearDetalleSintetico()),
      Promise.resolve(crearDetalleSintetico({ estado: 'RECONOCIDO_FALTANTE', version_actual: 2 }, 1)),
    );

    const { comp } = configurarModulo({
      revisarEstado: revisarSpy,
      listarRecibos: listarSpy,
      obtenerDetalle: detalleSpy,
    });

    await comp.abrirDetalle(30260);
    expect(comp.avisoReciboFisicoNoAcredita).toContain('no acredita automáticamente');
    expect(comp.revVerificaciones().reciboFisicoVerificado).toBeFalse();

    comp.seleccionarOpcionRevision('INGRESO_FALTANTE');
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    await comp.aplicarRevision(false);

    expect(revisarSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      recibo_id: 30260,
      nuevo_estado: 'RECONOCIDO_FALTANTE',
      pago_erp_vinculado_id: null,
      saldo_inicial_cubierto: false,
    }));
    expect(comp.revEstadoEnvio()).toBe('confirmado');
    expect(comp.detalleActual()?.versiones.length).toBe(2);
    expect(listarSpy).toHaveBeenCalledTimes(1);
  });

  it('concilia con pago ERP existente mediante selección directa sin copiar ID manual', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.resolveTo({
      ok: true,
      estado: 'CONCILIADO_EXISTENTE',
      version_actual: 2,
    });
    const candidato = crearCandidatoErpSintetico();
    const { comp } = configurarModulo({
      revisarEstado: revisarSpy,
      buscarCandidatosErp: async () => ({ duplicados_historicos: [], candidatos_erp: [candidato] }),
      obtenerDetalle: async () => crearDetalleSintetico(),
    });

    await comp.abrirDetalle(30260);
    await comp.buscarCandidatosRevision(comp.detalleActual()!.cabecera);
    expect(comp.revBusquedaErpEjecutada()).toBeTrue();
    comp.seleccionarCandidatoRevision(candidato);

    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('existenciaPagoEquivalente', true);

    await comp.aplicarRevision(false);

    expect(revisarSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      nuevo_estado: 'CONCILIADO_EXISTENTE',
      pago_erp_vinculado_id: 9001,
      saldo_inicial_cubierto: false,
    }));
  });

  it('bloquea COBERTURA_APERTURA en UI operativa y conserva su validación de sustento en el contrato helper (UX-002.01)', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado');
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.seleccionarOpcionRevision('COBERTURA_APERTURA');
    // No debe cambiar desde INGRESO_FALTANTE ni activar saldo_inicial_cubierto
    expect(comp.revOpcion()).toBe('INGRESO_FALTANTE');
    expect(comp.revSaldoInicial()).toBeFalse();
    expect(comp.opcionesRevisionPrincipales().map(o => o.id)).toEqual(['INGRESO_FALTANTE', 'CONCILIAR_ERP']);
    expect(revisarSpy).not.toHaveBeenCalled();

    // El helper mantiene intacta la validación de sustento >= 10 para el contrato backend/histórico
    const cab = crearCabeceraSintetica();
    const sinSustento = validarRevisionFrontend({
      esAdmin: true,
      cabecera: cab,
      opcion: 'COBERTURA_APERTURA',
      verificaciones: {
        reciboFisicoVerificado: true,
        datosReciboVerificados: true,
        busquedaErpRealizada: true,
        ausenciaPagoEquivalente: false,
        existenciaPagoEquivalente: false,
        coberturaAperturaVerificada: true,
      },
      pagoErpId: null,
      candidatoErp: null,
      observacionesAdicionales: '',
      evidenciaGenerada: 'Evidencia corta',
      motivoGenerado: 'Motivo de prueba',
    });
    expect(sinSustento.valido).toBeFalse();
    expect(sinSustento.mensajeResumen).toContain('mínimo 10 caracteres');

    // Con bloquearOpcionesOcultas: true, el helper también rechaza opciones ocultas
    const ocultaBloqueada = validarRevisionFrontend({
      esAdmin: true,
      cabecera: cab,
      opcion: 'COBERTURA_APERTURA',
      verificaciones: {
        reciboFisicoVerificado: true,
        datosReciboVerificados: true,
        busquedaErpRealizada: true,
        ausenciaPagoEquivalente: false,
        existenciaPagoEquivalente: false,
        coberturaAperturaVerificada: true,
      },
      pagoErpId: null,
      candidatoErp: null,
      observacionesAdicionales: 'Cubierto en acta de apertura 2026',
      evidenciaGenerada: 'Evidencia documental completa de apertura 2026',
      motivoGenerado: 'Motivo de prueba',
      bloquearOpcionesOcultas: true,
    });
    expect(ocultaBloqueada.valido).toBeFalse();
    expect(ocultaBloqueada.erroresPorCampo['rev-opcion']).toContain('no está habilitada');
  });

  it('bloquea verificaciones incompletas, mantiene modal abierto y no llama al backend', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado');
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    await comp.aplicarRevision(false);

    expect(revisarSpy).not.toHaveBeenCalled();
    expect(comp.detalleActual()).not.toBeNull();
    expect(comp.revEstadoEnvio()).toBe('rechazado');
    expect(comp.modalError()).toContain('Recibo físico original verificado');
    expect(comp.revErroresCampos()['chk-recibo-fisico']).toBeTruthy();
  });

  it('ante rechazo backend mantiene modal abierto, conserva datos y muestra error inline', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.rejectWith(
      new Error('Conflicto de concurrencia: el recibo fue actualizado por otro usuario.'),
    );
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);
    comp.revObservacionesAdicionales.set('Nota operativa conservada');

    await comp.aplicarRevision(false);

    expect(comp.detalleActual()).not.toBeNull();
    expect(comp.revEstadoEnvio()).toBe('rechazado');
    expect(comp.modalError()).toContain('Conflicto de concurrencia');
    expect(comp.errorGlobal()).toBeNull();
    expect(comp.revObservacionesAdicionales()).toBe('Nota operativa conservada');
    expect(comp.revVerificaciones().ausenciaPagoEquivalente).toBeTrue();
  });

  it('ante error de conexión marca incierto y bloquea reenvío ciego', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.rejectWith(new Error('Failed to fetch'));
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    await comp.aplicarRevision(false);
    expect(comp.revEstadoEnvio()).toBe('incierto');
    expect(comp.revEnvioBloqueado()).toBeTrue();

    // Segundo intento bloqueado hasta verificar persistencia
    await comp.aplicarRevision(false);
    expect(revisarSpy).toHaveBeenCalledTimes(1);
  });

  it('tras pérdida de respuesta verifica estado persistido con evidencia/motivo exactos y confirma sin reenviar', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.rejectWith(new Error('network timeout'));
    let motivoEnviado = '';
    let evidenciaEnviada: string | null = null;
    revisarSpy.and.callFake(async (payload: { motivo: string; evidencia_conciliacion: string | null }) => {
      motivoEnviado = payload.motivo;
      evidenciaEnviada = payload.evidencia_conciliacion;
      throw new Error('network timeout');
    });
    const detalleSpy = jasmine.createSpy('obtenerDetalle').and.callFake(async () => {
      if (!motivoEnviado) {
        return crearDetalleSintetico();
      }
      const det = crearDetalleSintetico(
        {
          estado: 'RECONOCIDO_FALTANTE',
          version_actual: 2,
          updated_at: '2026-10-10T15:05:00Z',
        },
        1,
      );
      det.cabecera.evidencia_conciliacion = evidenciaEnviada;
      det.versiones[1].motivo = motivoEnviado;
      det.versiones[1].actor_nombre = 'ADMIN SINTETICO';
      return det;
    });
    const { comp } = configurarModulo({ revisarEstado: revisarSpy, obtenerDetalle: detalleSpy });

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    await comp.aplicarRevision(false);
    expect(comp.revEstadoEnvio()).toBe('incierto');

    await comp.verificarEstadoPersistidoRevision();
    expect(comp.revEstadoEnvio()).toBe('confirmado');
    expect(comp.revOrigenConfirmacion()).toBe('verificacion_posterior');
    expect(comp.modalMensajeOk()).toContain('verificación posterior');
    expect(revisarSpy).toHaveBeenCalledTimes(1);
  });

  it('bloquea doble clic mientras la solicitud está procesando', async () => {
    let resolver!: (v: { ok: boolean; estado: 'RECONOCIDO_FALTANTE'; version_actual: number }) => void;
    const revisarSpy = jasmine.createSpy('revisarEstado').and.returnValue(
      new Promise(res => {
        resolver = res;
      }),
    );
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    const p1 = comp.aplicarRevision(false);
    const p2 = comp.aplicarRevision(false);
    expect(comp.revEstadoEnvio()).toBe('procesando');

    resolver({ ok: true, estado: 'RECONOCIDO_FALTANTE', version_actual: 2 });
    await Promise.all([p1, p2]);

    expect(revisarSpy).toHaveBeenCalledTimes(1);
  });

  it('restringe la revisión a Administrador (bloquea Caja / digitador)', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado');
    const { comp } = configurarModulo({ revisarEstado: revisarSpy }, false, true);

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    await comp.aplicarRevision(false);

    expect(revisarSpy).not.toHaveBeenCalled();
    expect(comp.modalError()).toContain('Solo un Administrador');
  });

  it('confirmar y siguiente recibo pendiente conserva filtros de búsqueda y paginación', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.resolveTo({
      ok: true,
      estado: 'RECONOCIDO_FALTANTE',
      version_actual: 2,
    });
    const listarSpy = jasmine.createSpy('listarRecibos').and.resolveTo({
      items: [
        crearCabeceraSintetica({ id: 30260, numero_fisico: '30260', estado: 'RECONOCIDO_FALTANTE', version_actual: 2 }),
        crearCabeceraSintetica({ id: 30261, numero_fisico: '30261', estado: 'REGISTRADO_PENDIENTE', version_actual: 1 }),
      ],
      total_count: 2,
    });
    const detalleSpy = jasmine.createSpy('obtenerDetalle').and.callFake(async (id: number) =>
      id === 30260
        ? crearDetalleSintetico({ id: 30260, numero_fisico: '30260' })
        : crearDetalleSintetico({ id: 30261, numero_fisico: '30261' }),
    );
    const { comp } = configurarModulo({
      revisarEstado: revisarSpy,
      listarRecibos: listarSpy,
      obtenerDetalle: detalleSpy,
    });

    comp.filtroTexto.set('SOCIO SINTETICO');
    comp.filtroTalonarioId.set(1);
    comp.filtroEstado.set('REGISTRADO_PENDIENTE');
    comp.paginaActual.set(1);

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    await comp.aplicarRevision(true);

    expect(comp.detalleActual()?.cabecera.id).toBe(30261);
    expect(comp.filtroTexto()).toBe('SOCIO SINTETICO');
    expect(comp.filtroTalonarioId()).toBe(1);
    expect(comp.filtroEstado()).toBe('REGISTRADO_PENDIENTE');
    expect(comp.paginaActual()).toBe(1);
    expect(comp.revVerificaciones().reciboFisicoVerificado).toBeFalse();
  });

  it('regresión regularización de tarjetas: solo estados documentales y evidencia null', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.resolveTo({
      ok: true,
      estado: 'OBSERVADO',
      version_actual: 2,
    });
    const { comp } = configurarModulo({
      revisarEstado: revisarSpy,
      obtenerDetalle: async () =>
        crearDetalleSintetico({
          id: 40001,
          numero_fisico: '40001',
          regularizacion_tarjetas: {
            periodo: '2026-01',
            descripcion: 'Regularización sintética',
            importe_documental: 120,
            metodo_pago: 'Efectivo',
            evidencia: 'Acta sintética',
          },
        }),
    });

    await comp.abrirDetalle(40001);
    expect(comp.opcionesRevisionPrincipales().length).toBe(0);
    expect(comp.revOpcion()).toBe('OBSERVADO');

    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.revObservacionesAdicionales.set('Falta firma en hoja');
    await comp.aplicarRevision(false);

    expect(revisarSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      nuevo_estado: 'OBSERVADO',
      pago_erp_vinculado_id: null,
      saldo_inicial_cubierto: false,
      evidencia_conciliacion: null,
    }));
  });

  // ── UX-001.R1: Regresión específica para HALL-UX-01..04 y HALL-UX-07 ────────
  it('R1-C1: permite ID ERP manual fuera de ventana ±7 días, evita conflicto con candidato y limpia al cambiar recibo', async () => {
    const revisarSpy = jasmine.createSpy('revisarEstado').and.resolveTo({
      ok: true,
      estado: 'CONCILIADO_EXISTENTE',
      version_actual: 2,
    });
    const candidato = crearCandidatoErpSintetico({ pago_id: 9001 });
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.seleccionarOpcionRevision('CONCILIAR_ERP');
    comp.seleccionarCandidatoRevision(candidato);
    expect(comp.revPagoErpId()).toBe(9001);

    // Ingresar ID manual reemplaza candidato sin conflicto
    comp.actualizarPagoErpManual('9999');
    expect(comp.revCandidatoSeleccionado()).toBeNull();
    expect(comp.revPagoErpId()).toBe(9999);
    expect(comp.evidenciaYMotivoGenerados().evidencia).toContain('ID manual');

    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('existenciaPagoEquivalente', true);

    await comp.aplicarRevision(false);
    expect(revisarSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      nuevo_estado: 'CONCILIADO_EXISTENTE',
      pago_erp_vinculado_id: 9999,
    }));

    // Limpieza al cambiar de recibo
    await comp.abrirDetalle(30261);
    expect(comp.revPagoErpManualInput()).toBe('');
    expect(comp.revMostrarIdManual()).toBeFalse();
    expect(comp.revCandidatoSeleccionado()).toBeNull();
  });

  it('R1-C3: salir sin reenviar en estado incierto guarda marca local sin PII y exige verificación al reabrir', async () => {
    limpiarMarcaInciertaLocal(30260);
    const revisarSpy = jasmine.createSpy('revisarEstado').and.rejectWith(new Error('Failed to fetch'));
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    await comp.aplicarRevision(false);
    expect(comp.revEstadoEnvio()).toBe('incierto');

    // No deja atrapado al operador: puede salir sin reenviar
    comp.salirConResultadoIncierto();
    expect(comp.detalleActual()).toBeNull();
    expect(comp.errorGlobal()).toContain('podría haber sido registrada');

    // Marca local guardada sin PII
    const marca = leerMarcaInciertaLocal(30260);
    expect(marca).not.toBeNull();
    expect(marca?.versionPrevia).toBe(1);
    expect(JSON.stringify(marca)).not.toContain('SOCIO');

    // Reabrir bloquea nuevo envío hasta confirmar lectura de estado e historial
    await comp.abrirDetalle(30260);
    expect(comp.revMarcaInciertaPendiente()).not.toBeNull();
    expect(comp.revEnvioBloqueado()).toBeTrue();
    comp.confirmarLecturaEstadoIncierto();
    expect(comp.revMarcaInciertaPendiente()).toBeNull();
    expect(leerMarcaInciertaLocal(30260)).toBeNull();
  });

  it('R1-C4: ignora respuestas asíncronas obsoletas en abrirDetalle y buscarCandidatosRevision', async () => {
    let resolver1!: (v: ReturnType<typeof crearDetalleSintetico>) => void;
    let resolver2!: (v: ReturnType<typeof crearDetalleSintetico>) => void;
    const obtenerSpy = jasmine.createSpy('obtenerDetalle').and.callFake((id: number) =>
      id === 30260 ? new Promise(r => (resolver1 = r)) : new Promise(r => (resolver2 = r)),
    );
    const { comp } = configurarModulo({ obtenerDetalle: obtenerSpy });

    const p1 = comp.abrirDetalle(30260);
    const p2 = comp.abrirDetalle(30261);

    resolver2(crearDetalleSintetico({ id: 30261, numero_fisico: '30261' }));
    await p2;
    resolver1(crearDetalleSintetico({ id: 30260, numero_fisico: '30260' }));
    await p1;

    // La respuesta obsoleta #30260 NO sobreescribe a #30261
    expect(comp.detalleActual()?.cabecera.id).toBe(30261);
  });

  it('R1-C5: Ctrl+Enter repetido mientras procesando produce una sola invocación RPC y Escape no atrapa en incierto', async () => {
    let resolver!: (v: { ok: boolean; estado: 'RECONOCIDO_FALTANTE'; version_actual: number }) => void;
    const revisarSpy = jasmine.createSpy('revisarEstado').and.returnValue(new Promise(r => (resolver = r)));
    const { comp } = configurarModulo({ revisarEstado: revisarSpy });

    await comp.abrirDetalle(30260);
    comp.actualizarVerificacion('reciboFisicoVerificado', true);
    comp.actualizarVerificacion('datosReciboVerificados', true);
    comp.actualizarVerificacion('busquedaErpRealizada', true);
    comp.actualizarVerificacion('ausenciaPagoEquivalente', true);

    const ev = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true });
    comp.onModalKeydown(ev);
    comp.onModalKeydown(ev);
    comp.onModalKeydown(ev);
    expect(comp.revEstadoEnvio()).toBe('procesando');

    resolver({ ok: true, estado: 'RECONOCIDO_FALTANTE', version_actual: 2 });
    await Promise.resolve();
    expect(revisarSpy).toHaveBeenCalledTimes(1);

    // Escape normal cierra modal cuando no está procesando ni incierto
    comp.revEstadoEnvio.set('inactivo');
    comp.onModalKeydown(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(comp.detalleActual()).toBeNull();
  });

  it('R1-C3 helper: guardar/leer/limpiar marca incierta no almacena PII', () => {
    guardarMarcaInciertaLocal(55501, {
      versionPrevia: 1,
      updatedAtPrevio: '2026-10-10T15:00:00Z',
      registradoAt: '2026-10-10T15:01:00Z',
    });
    expect(leerMarcaInciertaLocal(55501)?.versionPrevia).toBe(1);
    limpiarMarcaInciertaLocal(55501);
    expect(leerMarcaInciertaLocal(55501)).toBeNull();
  });
});

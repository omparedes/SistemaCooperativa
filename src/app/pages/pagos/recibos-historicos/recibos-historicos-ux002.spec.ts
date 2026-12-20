import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import { RecibosHistoricosComponent } from './recibos-historicos.component';
import { RecibosHistoricosService } from './recibos-historicos.service';
import {
  esOpcionRevisionHabilitadaEnUI,
  obtenerEtiquetaEstado,
  obtenerOpcionInicialDesdeCabecera,
  obtenerOpcionesRevision,
  OPCIONES_REVISION,
} from './recibos-historicos-revision.helper';
import {
  calcularCapacidadRango,
  calcularRangoFechasMes,
  construirResumenTalonario,
  derivarAmbitoInterno,
  derivarSerieInterna,
  detectarAdvertenciasSolapamientoTalonario,
  formatearRangoFolios,
  generarCodigoTalonarioSugerido,
  inferirMesDeTalonario,
  normalizarFolioInput,
  validarFormularioTalonario,
} from './recibos-historicos-talonarios.helper';
import { ReciboHistoricoResumen, TalonarioHistorico } from './recibos-historicos.model';

function crearTalonarioSocEnero(): TalonarioHistorico {
  return {
    id: 1,
    codigo_talonario: 'SOC-ENERO',
    serie: 'SOC',
    ambito_numeracion: '2026',
    tipo_pagador_objetivo: 'socio',
    fecha_inicio_habilitada: '2026-01-01',
    fecha_corte_real: null,
    rango_desde: 30260,
    rango_hasta: 30402,
    operador_asignado_id: null,
    operador_asignado_nombre: null,
    activo: true,
    observacion: 'Talonario existente de referencia',
    total_registrados: 1,
    capacidad_esperada: 143,
    total_anulados: 0,
    total_pendientes_revision: 1,
    ultimo_numero_fisico: '030260',
  };
}

function crearReciboApertura(): ReciboHistoricoResumen {
  return {
    id: 30261,
    talonario_id: 1,
    codigo_talonario: 'SOC-ENERO',
    serie_fisica: 'SOC',
    numero_fisico: '030261',
    fecha_recibo: '2026-01-06',
    fecha_digitacion: '2026-12-20',
    digitado_at: '2026-12-20T10:00:00Z',
    digitado_por: 'uid-op-1',
    operador_nombre: 'Asistente Demo',
    tipo_pagador: 'socio',
    socio_id: 102,
    inquilino_id: null,
    puesto_id: 16,
    pagador_nombre: 'Socio Sintético Beta',
    numero_puesto: 'A-102',
    atribucion_estado: 'VERIFICADA',
    estado: 'CONCILIADO_EXISTENTE',
    total_general: 120,
    subtotal_efectivo: 0,
    subtotal_transferencia: 120,
    transferencia_sin_referencia: false,
    pago_erp_vinculado_id: null,
    saldo_inicial_cubierto: true,
    version_actual: 2,
    updated_at: '2026-12-20T10:15:00Z',
  };
}

describe('UX-002 — Revisión rápida (2 opciones), talonarios simplificados y modal', () => {
  describe('UX-002.01 — Ocultación segura de COBERTURA_APERTURA', () => {
    it('expone exactamente 2 opciones principales y mantiene 3 secundarias', () => {
      const opciones = obtenerOpcionesRevision(false);
      expect(opciones.filter(o => o.grupo === 'principal').map(o => o.id)).toEqual([
        'INGRESO_FALTANTE',
        'CONCILIAR_ERP',
      ]);
      expect(opciones.filter(o => o.grupo === 'secundario').map(o => o.id)).toEqual([
        'OBSERVADO',
        'PENDIENTE',
        'ANULADO',
      ]);
    });

    it('conserva las descripciones operativas exactas en las 2 opciones principales', () => {
      const faltante = OPCIONES_REVISION.find(o => o.id === 'INGRESO_FALTANTE')!;
      const conciliar = OPCIONES_REVISION.find(o => o.id === 'CONCILIAR_ERP')!;
      expect(faltante.descripcion).toBe('El recibo físico corresponde a un pago que no está registrado en el ERP.');
      expect(conciliar.descripcion).toBe('El recibo físico corresponde a un pago ya registrado en el ERP.');
    });

    it('mantiene COBERTURA_APERTURA en el catálogo técnico pero la bloquea en UI', () => {
      const apertura = OPCIONES_REVISION.find(o => o.id === 'COBERTURA_APERTURA');
      expect(apertura).toBeDefined();
      expect(apertura?.ocultaEnFlujoOperativo).toBeTrue();
      expect(esOpcionRevisionHabilitadaEnUI('COBERTURA_APERTURA', false)).toBeFalse();
      expect(esOpcionRevisionHabilitadaEnUI('INGRESO_FALTANTE', false)).toBeTrue();
      expect(esOpcionRevisionHabilitadaEnUI('CONCILIAR_ERP', false)).toBeTrue();
    });

    it('interpreta correctamente un registro histórico clasificado previamente como apertura sin preseleccionarlo', () => {
      const cab = crearReciboApertura();
      expect(obtenerEtiquetaEstado(cab.estado, { saldoInicialCubierto: cab.saldo_inicial_cubierto })).toBe('Cubierto por apertura');
      expect(obtenerOpcionInicialDesdeCabecera(cab)).toBe('OBSERVADO');
    });
  });

  describe('UX-002.05 / 06 / 07 — Helper de talonarios simplificados', () => {
    it('calcula capacidad exacta como hasta - desde + 1 y rechaza rangos inválidos', () => {
      expect(calcularCapacidadRango(30260, 30402)).toBe(143);
      expect(calcularCapacidadRango(100, 100)).toBe(1);
      expect(calcularCapacidadRango(30402, 30260)).toBeNull();
      expect(calcularCapacidadRango(0, 10)).toBeNull();
      expect(calcularCapacidadRango(null, 10)).toBeNull();
    });

    it('conserva ceros iniciales al normalizar y formatear folios', () => {
      const n = normalizarFolioInput('030260');
      expect(n.numero).toBe(30260);
      expect(n.longitudCeros).toBe(6);
      expect(formatearRangoFolios(30260, 30402)).toBe('030260–030402');
    });

    it('deriva serie/ámbito y genera código determinístico evitando colisiones (-2, -3)', () => {
      expect(derivarSerieInterna('socio')).toBe('SOC');
      expect(derivarSerieInterna('inquilino')).toBe('INQ');
      expect(derivarSerieInterna('mixto')).toBe('MIX');
      expect(derivarAmbitoInterno(2026)).toBe('2026');

      expect(generarCodigoTalonarioSugerido('socio', 1, 2026, [])).toBe('SOC-ENERO-2026');
      expect(generarCodigoTalonarioSugerido('socio', 1, 2026, ['SOC-ENERO-2026'])).toBe('SOC-ENERO-2026-2');
      expect(
        generarCodigoTalonarioSugerido('socio', 1, 2026, ['SOC-ENERO-2026', 'soc-enero-2026-2']),
      ).toBe('SOC-ENERO-2026-3');
    });

    it('construye el resumen de referencia Socios — Enero 2026 (030260–030402, 143 folios)', () => {
      const r = construirResumenTalonario({
        tipo: 'socio',
        mes: 1,
        anio: 2026,
        folioDesdeTexto: '030260',
        folioHastaTexto: '030402',
        codigosExistentes: [],
      });
      expect(r.nombreVisible).toBe('Socios — Enero 2026');
      expect(r.codigoSugerido).toBe('SOC-ENERO-2026');
      expect(r.serieInterna).toBe('SOC');
      expect(r.ambitoInterno).toBe('2026');
      expect(r.rangoFormateado).toBe('030260–030402');
      expect(r.capacidadRango).toBe(143);
    });

    it('valida rango invertido, código duplicado y solapamiento contra talonarios activos', () => {
      const existentes = [crearTalonarioSocEnero()];

      const invertido = validarFormularioTalonario({
        editandoId: null,
        mes: 1,
        anio: 2026,
        tipo: 'socio',
        folioDesdeTexto: '030500',
        folioHastaTexto: '030400',
        codigoTalonario: 'SOC-ENERO-2026',
        serie: 'SOC',
        ambito: '2026',
        fechaInicio: '2026-01-01',
        fechaCorte: '',
        activo: true,
        talonariosExistentes: existentes,
      });
      expect(invertido.valido).toBeFalse();
      expect(invertido.erroresPorCampo['tal-hasta']).toBeTruthy();

      const duplicado = validarFormularioTalonario({
        editandoId: null,
        mes: 1,
        anio: 2026,
        tipo: 'socio',
        folioDesdeTexto: '031000',
        folioHastaTexto: '031100',
        codigoTalonario: 'SOC-ENERO',
        serie: 'SOC',
        ambito: '2026',
        fechaInicio: '2026-01-01',
        fechaCorte: '',
        activo: true,
        talonariosExistentes: existentes,
      });
      expect(duplicado.valido).toBeFalse();
      expect(duplicado.erroresPorCampo['tal-codigo']).toContain('SOC-ENERO');

      const solapado = validarFormularioTalonario({
        editandoId: null,
        mes: 2,
        anio: 2026,
        tipo: 'socio',
        folioDesdeTexto: '030400',
        folioHastaTexto: '030500',
        codigoTalonario: 'SOC-FEBRERO-2026',
        serie: 'SOC',
        ambito: '2026',
        fechaInicio: '2026-01-01',
        fechaCorte: '',
        activo: true,
        talonariosExistentes: existentes,
      });
      expect(solapado.valido).toBeFalse();
      expect(solapado.erroresPorCampo['tal-desde']).toContain('solapa');
    });

    it('infiere mes del código de talonario y calcula rango exacto de fechas mensuales', () => {
      expect(inferirMesDeTalonario({ codigo_talonario: 'SOC-ENERO' })).toBe(1);
      expect(inferirMesDeTalonario({ codigo_talonario: 'INQ-FEBRERO-2026' })).toBe(2);
      expect(inferirMesDeTalonario({ codigo_talonario: 'LOTE-ESPECIAL' })).toBeNull();
      expect(calcularRangoFechasMes(2026, 2)).toEqual({ desde: '2026-02-01', hasta: '2026-02-28' });
      expect(calcularRangoFechasMes(2026, null)).toEqual({ desde: '2026-01-01', hasta: '2026-12-31' });
    });
  });

  describe('Integración de componente — UX-002.03, UX-002.09 y UX-002.10', () => {
    function crearComponente(overrides?: Partial<RecibosHistoricosService>) {
      const mockSvc: Partial<RecibosHistoricosService> = {
        cargarCapacidadRegularizacion: async () => true,
        cargarCatalogos: async () => ({ conceptos: [], personas: [], puestos: [] }),
        listarTalonarios: async () => [crearTalonarioSocEnero()],
        listarRecibos: async () => ({ items: [crearReciboApertura()], total_count: 1 }),
        obtenerDetalle: async () => ({
          cabecera: {
            ...crearReciboApertura(),
            fuente_documento: 'Talonario físico',
            observacion: null,
            evidencia_conciliacion: null,
          },
          detalle: [],
          versiones: [],
        }),
        obtenerPanelAvance: async () => ({
          fecha_desde_efectiva: '2026-01-01',
          fecha_hasta_efectiva: '2026-12-31',
          cobertura_meta: 'SIN_META',
          total_documentos: 1,
          recibos_individuales: 1,
          regularizaciones_tarjetas: 0,
          conciliados: 1,
          reconocidos_faltantes: 0,
          pendientes_revision: 0,
          observados: 0,
          anulados: 0,
          cantidad_esperada: null,
          faltantes_para_meta: null,
          porcentaje_captura: null,
          excede_esperado: false,
          monto_reconocido_faltante: 0,
          monto_provisional_pendiente: 0,
          monto_conciliado_existente: 120,
          monto_cierre_referencia: null,
          por_estado: [],
          por_operador: [],
          faltantes_estado: 'CALCULADO',
          faltantes_numeracion: [30262, 30263],
        }),
        guardarTalonario: jasmine.createSpy('guardarTalonario').and.resolveTo({ ok: true, talonario_id: 2 }),
        ...overrides,
      };
      const mockAuth = {
        esAdmin: () => true,
        esCaja: () => false,
        esAsistente: () => false,
        perfil: () => ({ id: 'uid-admin-1', nombres: 'Admin Demo', rol: 'Administrador' }),
      };

      TestBed.configureTestingModule({
        imports: [RecibosHistoricosComponent],
        providers: [
          { provide: RecibosHistoricosService, useValue: mockSvc },
          { provide: AuthService, useValue: mockAuth },
        ],
      });
      const fixture = TestBed.createComponent(RecibosHistoricosComponent);
      return { fixture, comp: fixture.componentInstance, mockSvc };
    }

    it('al editar SOC-ENERO preserva exactamente código, serie, ámbito y fechas sin sobreescribirlos', () => {
      const { comp } = crearComponente();
      const tal = crearTalonarioSocEnero();
      comp.talonarios.set([tal]);

      comp.editarTalonario(tal);
      expect(comp.modalTalonarioAbierto()).toBeTrue();
      expect(comp.talAvanzadaAbierta()).toBeFalse();
      expect(comp.nuevoTalCodigo()).toBe('SOC-ENERO');
      expect(comp.nuevoTalSerie()).toBe('SOC');
      expect(comp.nuevoTalAmbito()).toBe('2026');
      expect(comp.nuevoTalInicio()).toBe('2026-01-01');
      expect(comp.nuevoTalCorte()).toBe('');
      expect(comp.talDesdeTexto()).toBe('030260');
      expect(comp.talHastaTexto()).toBe('030402');
    });

    it('al abrir Nuevo Talonario inicia con Configuración avanzada cerrada y sin fecha de corte inventada', () => {
      const { comp } = crearComponente();
      comp.abrirModalNuevoTalonario();
      expect(comp.modalTalonarioAbierto()).toBeTrue();
      expect(comp.talAvanzadaAbierta()).toBeFalse();
      expect(comp.nuevoTalCorte()).toBe('');
      expect(comp.talAnio()).toBe(2026);
    });

    it('al cambiar mes en filtros de revisión actualiza el rango y preserva el mes seleccionado', () => {
      const { comp } = crearComponente();
      comp.cambiarFiltroAnio(2026);
      comp.cambiarFiltroMes(3);
      expect(comp.filtroDesde()).toBe('2026-03-01');
      expect(comp.filtroHasta()).toBe('2026-03-31');
      expect(comp.filtroMes()).toBe(3);
    });

    it('renderiza modal con z-[100000] y 3 regiones (header, body scrollable y footer fijo)', async () => {
      const { fixture, comp } = crearComponente();
      await comp.abrirDetalle(30261);
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      const header = el.querySelector('#modal-rh-header');
      const body = el.querySelector('#modal-rh-body');
      const footer = el.querySelector('#modal-rh-footer');
      expect(header).not.toBeNull();
      expect(body).not.toBeNull();
      expect(footer).not.toBeNull();
      const overlay = el.querySelector('#modal-rh-contenedor')?.parentElement;
      expect(overlay?.className).toContain('z-[100000]');
      expect(el.textContent).toContain('Cubierto por saldo inicial o apertura');
      expect(el.textContent).toContain('sin reclasificarlo automáticamente');
    });

    it('pasa tipo_pagador a listarRecibos cuando el usuario filtra por tipo de pagador', async () => {
      const listarSpy = jasmine.createSpy('listarRecibos').and.resolveTo({ items: [], total_count: 0 });
      const { comp } = crearComponente({ listarRecibos: listarSpy });
      comp.filtroTipoPagador.set('inquilino');
      await comp.buscarRecibos(true);
      expect(listarSpy).toHaveBeenCalledWith(
        jasmine.objectContaining({ tipo_pagador: 'inquilino' }),
      );
    });

    it('R1-C2: detecta advertencias preventivas contra talonarios activos e inactivos sin inducir series artificiales', () => {
      const activo = crearTalonarioSocEnero();
      const inactivo: TalonarioHistorico = {
        ...crearTalonarioSocEnero(),
        id: 2,
        codigo_talonario: 'SOC-INACTIVO-2026',
        rango_desde: 30500,
        rango_hasta: 30600,
        activo: false,
      };
      const advAct = detectarAdvertenciasSolapamientoTalonario({
        editandoId: null,
        tipo: 'socio',
        serie: 'SOC',
        folioDesdeTexto: '030300',
        folioHastaTexto: '030450',
        talonariosExistentes: [activo, inactivo],
      });
      expect(advAct.length).toBe(1);
      expect(advAct[0].nivel).toBe('error');
      expect(advAct[0].mensaje).toContain('No cree una serie artificial');

      const advInact = detectarAdvertenciasSolapamientoTalonario({
        editandoId: null,
        tipo: 'socio',
        serie: 'SOC',
        folioDesdeTexto: '030510',
        folioHastaTexto: '030550',
        talonariosExistentes: [activo, inactivo],
      });
      expect(advInact.length).toBe(1);
      expect(advInact[0].nivel).toBe('advertencia');
      expect(advInact[0].mensaje).toContain('inactivo');
      expect(advInact[0].mensaje).toContain('no cree una serie artificial');
    });

    it('R1-C2: protege el campo #tal-serie como readonly en Configuración avanzada', () => {
      const { fixture, comp } = crearComponente();
      comp.abrirModalNuevoTalonario();
      comp.talAvanzadaAbierta.set(true);
      fixture.detectChanges();

      const serieInput = (fixture.nativeElement as HTMLElement).querySelector('#tal-serie') as HTMLInputElement | null;
      expect(serieInput).not.toBeNull();
      expect(serieInput?.readOnly).toBeTrue();
    });

    it('R1-C3: buscarRecibos descarta respuestas y errores obsoletos en orden inverso y mantiene buscandoLista consistente', async () => {
      let res1!: (v: { items: ReciboHistoricoResumen[]; total_count: number }) => void;
      let res2!: (v: { items: ReciboHistoricoResumen[]; total_count: number }) => void;
      let call = 0;
      const listarSpy = jasmine.createSpy('listarRecibos').and.callFake(() => {
        call++;
        return new Promise(resolve => {
          if (call === 1) res1 = resolve;
          else res2 = resolve;
        });
      });

      const { comp } = crearComponente({ listarRecibos: listarSpy });
      const p1 = comp.buscarRecibos(true);
      const p2 = comp.buscarRecibos(true);

      res2({ items: [crearReciboApertura()], total_count: 1 });
      await p2;
      expect(comp.buscandoLista()).toBeFalse();
      expect(comp.listaRecibos()[0].id).toBe(30261);

      // Respuesta obsoleta llega después: NO debe sobrescribir ni alterar estado
      res1({ items: [{ ...crearReciboApertura(), id: 99999 }], total_count: 99 });
      await p1;
      expect(comp.listaRecibos()[0].id).toBe(30261);
      expect(comp.totalRecibos()).toBe(1);
    });

    it('R1-C3: cargarPanelAvance descarta respuestas obsoletas en orden inverso', async () => {
      let res1!: (v: Awaited<ReturnType<RecibosHistoricosService['obtenerPanelAvance']>>) => void;
      let res2!: (v: Awaited<ReturnType<RecibosHistoricosService['obtenerPanelAvance']>>) => void;
      let call = 0;
      const panelBase = {
        fecha_desde_efectiva: '2026-01-01',
        fecha_hasta_efectiva: '2026-12-31',
        cobertura_meta: 'SIN_META' as const,
        total_documentos: 0,
        conciliados: 0,
        reconocidos_faltantes: 0,
        pendientes_revision: 0,
        observados: 0,
        anulados: 0,
        cantidad_esperada: null,
        faltantes_para_meta: null,
        porcentaje_captura: null,
        excede_esperado: false,
        monto_reconocido_faltante: 0,
        monto_provisional_pendiente: 0,
        monto_conciliado_existente: 0,
        monto_cierre_referencia: null,
        por_estado: [],
        por_operador: [],
        faltantes_estado: 'SIN_TALONARIO' as const,
        faltantes_numeracion: [],
      };
      const panelSpy = jasmine.createSpy('obtenerPanelAvance').and.callFake(() => {
        call++;
        return new Promise(resolve => {
          if (call === 1) res1 = resolve;
          else res2 = resolve;
        });
      });

      const { comp } = crearComponente({ obtenerPanelAvance: panelSpy });
      const p1 = comp.cargarPanelAvance();
      const p2 = comp.cargarPanelAvance();

      res2({ ...panelBase, total_documentos: 20 });
      await p2;
      expect(comp.panel()?.total_documentos).toBe(20);

      res1({ ...panelBase, total_documentos: 5 });
      await p1;
      expect(comp.panel()?.total_documentos).toBe(20);
    });

    it('R1-C4 y R1-C5: aplica contraste dark:text-* en modal y muestra "Sin meta específica para este filtro."', async () => {
      const { fixture, comp } = crearComponente();
      await comp.abrirDetalle(30261);
      comp.tabActiva.set('panel');
      comp.panelTipoPagador.set('socio');
      await comp.cargarPanelAvance();
      fixture.detectChanges();

      const el = fixture.nativeElement as HTMLElement;
      expect(el.textContent).toContain('Sin meta específica para este filtro.');
      expect(el.innerHTML).toContain('dark:text-gray-200');
      expect(el.innerHTML).toContain('dark:text-gray-100');
    });
  });
});

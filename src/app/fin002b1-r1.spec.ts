import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { HistorialUnificadoService, HistorialUnificadoRespuesta } from './core/services/historial-unificado.service';
import { PagosService } from './core/services/pagos.service';
import { InquilinosService } from './core/services/inquilinos.service';
import { PdfGeneratorService } from './core/services/pdf-generator.service';
import { AuthService } from './core/services/auth.service';
import { InquilinoDetailComponent } from './pages/socios/inquilino-detail.component';
import { RecibosHistoricosComponent } from './pages/pagos/recibos-historicos/recibos-historicos.component';
import { RecibosHistoricosService } from './pages/pagos/recibos-historicos/recibos-historicos.service';

describe('FIN-002B.1-R1 Remediación focalizada', () => {
  it('FIN-A1-03 & FIN-A1-05: resuelve accion ERP >100 por ID y descarta respuesta ERP tardia bajo filtro Historicos', async () => {
    let resolverErpTardio!: (v: HistorialUnificadoRespuesta) => void;
    const promesaErp = new Promise<HistorialUnificadoRespuesta>((res) => {
      resolverErpTardio = res;
    });

    const respHistorico: HistorialUnificadoRespuesta = {
      persona: { tipo: 'inquilino', id: 36, nombre: 'PRUEBA', dni: '00000036' },
      contadores: {
        erp_vigentes: 28,
        erp_anulados: 4,
        erp_total: 32,
        historicos_total: 1,
        historicos_reconocidos: 1,
        historicos_conciliados: 0,
        historicos_pendientes: 0,
        historicos_anulados: 0,
        total: 33,
      },
      registros: [
        {
          uid: 'HISTORICO:2',
          origen: 'HISTORICO',
          origen_id: 2,
          fecha_efectiva: '2026-01-03',
          fecha_registro: '2026-12-21T10:00:00Z',
          documento_codigo: 'INQ-003165',
          talonario_codigo: 'INQ-ENERO-2026',
          importe: 94.9,
          monto_saldo_favor_aplicado: 0,
          metodo_pago: 'Transferencia',
          referencia_bancaria: null,
          estado: 'RECONOCIDO_FALTANTE',
          anulado: false,
          motivo_anulacion: null,
          atribucion_estado: 'SIN_PUESTO',
          puesto_id: null,
          codigo_puesto: null,
          pago_erp_vinculado_id: null,
          pago_erp_vinculado_codigo: null,
          observacion: null,
          fuente_documento: null,
          version_actual: 1,
          pagador_nombre: 'PRUEBA',
          pagador_dni: '00000036',
          conceptos: [],
        },
      ],
      filtro_origen: 'historico',
      limit: 50,
      offset: 0,
    };

    const histSpy = jasmine.createSpyObj<HistorialUnificadoService>('HistorialUnificadoService', ['obtenerHistorial']);
    histSpy.obtenerHistorial.and.callFake((_t, _id, filtro) => {
      if (filtro === 'erp') return promesaErp;
      return Promise.resolve(respHistorico);
    });

    const pagoRemoto = {
      id: 999,
      codigo_transaccion: 'RIB-ROW-150',
      fecha_pago: '2026-01-01T10:00:00Z',
      monto_total: 10,
      total_aplicado: 10,
      saldo_utilizado: 0,
      metodo_pago: 'Efectivo' as const,
      comprobante: null,
      codigo_puesto: '61-E',
      anulado: false,
      motivo_anulacion: null,
      deleted_at: null,
      detalle: [],
    };
    const pagosSpy = jasmine.createSpyObj<PagosService>('PagosService', [
      'obtenerHistorialPorPagador',
      'obtenerPagoPorId',
      'cargarDeudasPuesto',
      'suscribirCambiosDePagos',
    ]);
    pagosSpy.obtenerHistorialPorPagador.and.resolveTo([]);
    pagosSpy.obtenerPagoPorId.and.resolveTo(pagoRemoto);
    pagosSpy.cargarDeudasPuesto.and.resolveTo([]);
    pagosSpy.suscribirCambiosDePagos.and.returnValue(() => {});

    const inqSpy = jasmine.createSpyObj<InquilinosService>('InquilinosService', ['cargarDetalle']);
    inqSpy.cargarDetalle.and.resolveTo({
      id: 36, dni: '00000036', nombres: 'PRUEBA', apellidos: 'A105',
      direccion: null, telefono: null, email: null, saldo_a_favor: 0,
      arriendo_vigente: null, almacenes_vigentes: [], historial_arriendos: [],
    } as never);

    await TestBed.configureTestingModule({
      imports: [InquilinoDetailComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: of(convertToParamMap({ id: '36' })),
            snapshot: { paramMap: convertToParamMap({ id: '36' }) },
          },
        },
        { provide: HistorialUnificadoService, useValue: histSpy },
        { provide: PagosService, useValue: pagosSpy },
        { provide: InquilinosService, useValue: inqSpy },
        { provide: PdfGeneratorService, useValue: jasmine.createSpyObj('PdfGeneratorService', ['generarYAbrir', 'generarCopiaHistoricaYAbrir']) },
        { provide: AuthService, useValue: { esAdmin: () => true } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(InquilinoDetailComponent);
    const comp = fixture.componentInstance;

    // FIN-A1-05: dispara consulta ERP lenta y luego cambia a Históricos
    const p1 = comp.onFiltroHistorialChange('erp');
    await comp.onFiltroHistorialChange('historico');
    resolverErpTardio({ ...respHistorico, filtro_origen: 'erp', registros: [] });
    await p1;

    expect(comp.filtroHistorial()).toBe('historico');
    expect(comp.historialUnificado().length).toBe(1);
    expect(comp.historialUnificado()[0].documento_codigo).toBe('INQ-003165');

    // FIN-A1-03: acción Anular sobre ID 999 (ausente en historial() legado)
    await comp.onAnularPagoErp(999);
    expect(pagosSpy.obtenerPagoPorId).toHaveBeenCalledWith(999);
    expect(comp.pagoAAnular()?.codigo_transaccion).toBe('RIB-ROW-150');
    expect(comp.modalAnularAbierto()).toBeTrue();
  });

  it('FIN-A1-04: RecibosHistoricosComponent muestra error claro ante reciboId invalido en URL', async () => {
    const rhSpy = jasmine.createSpyObj<RecibosHistoricosService>('RecibosHistoricosService', [
      'cargarCatalogos',
      'listarTalonarios',
      'cargarCapacidadRegularizacion',
      'obtenerDetalle',
    ]);
    rhSpy.cargarCatalogos.and.resolveTo({ conceptos: [], personas: [], puestos: [] });
    rhSpy.listarTalonarios.and.resolveTo([]);
    rhSpy.cargarCapacidadRegularizacion.and.resolveTo(false);

    await TestBed.configureTestingModule({
      imports: [RecibosHistoricosComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: convertToParamMap({ reciboId: 'abc' }) },
          },
        },
        { provide: RecibosHistoricosService, useValue: rhSpy },
        { provide: AuthService, useValue: { esAdmin: () => true, perfil: () => null } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(RecibosHistoricosComponent);
    const comp = fixture.componentInstance;
    await comp.ngOnInit();

    expect(comp.tabActiva()).toBe('revision');
    expect(comp.errorGlobal()).toContain('inválido');
    expect(rhSpy.obtenerDetalle).not.toHaveBeenCalled();
  });
});

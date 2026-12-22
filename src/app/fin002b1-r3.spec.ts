import { TestBed } from '@angular/core/testing';
import { BehaviorSubject } from 'rxjs';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { SocioDetailComponent } from './pages/socios/socio-detail.component';
import { InquilinoDetailComponent } from './pages/socios/inquilino-detail.component';
import { SociosService } from './core/services/socios.service';
import { InquilinosService } from './core/services/inquilinos.service';
import { PagosService } from './core/services/pagos.service';
import { HistorialUnificadoService } from './core/services/historial-unificado.service';
import { PdfGeneratorService } from './core/services/pdf-generator.service';
import { AuthService } from './core/services/auth.service';
import { BeneficiosService } from './core/services/beneficios.service';

describe('FIN-002B.1-R3 Identidad atómica en Padrón (DOM visible)', () => {
  const emptyHist = {
    persona: { tipo: 'socio' as const, id: 36, nombre: 'SOCIO TRES SEIS', dni: '90000036' },
    contadores: {
      erp_vigentes: 0, erp_anulados: 0, erp_total: 0,
      historicos_total: 0, historicos_reconocidos: 0, historicos_conciliados: 0,
      historicos_pendientes: 0, historicos_anulados: 0, total: 0,
    },
    registros: [],
    filtro_origen: 'todos' as const,
    limit: 50,
    offset: 0,
  };

  it('CA-R3-01: SocioDetailComponent conserva cabecera visible de 36 tras respuesta tardia de 205', async () => {
    const paramMap$ = new BehaviorSubject(convertToParamMap({ id: '36' }));
    let resolver205!: (v: unknown) => void;
    const p205 = new Promise((res) => { resolver205 = res; });

    const sociosSpy = jasmine.createSpyObj<SociosService>('SociosService', ['cargarDetalle', 'cargarDeudasVigentes']);
    sociosSpy.cargarDetalle.and.callFake((id: number) => {
      if (id === 205) return p205 as never;
      return Promise.resolve({
        id: 36, dni: '90000036', nombres: 'SOCIO TRES SEIS', apellidos: 'PRUEBA DOC',
        estado: 'Activo', habilitado: true, fecha_ingreso: '2020-01-01',
        direccion: null, telefono: null, email: null, saldo_a_favor: 0,
        cobro_admin_activo: true, cobro_prev_social_activo: true,
        es_institucional: false, titularidades: [], puesto_vigente: null, almacenes_vigentes: [],
      } as never);
    });
    sociosSpy.cargarDeudasVigentes.and.resolveTo([]);

    const pagosSpy = jasmine.createSpyObj<PagosService>('PagosService', ['obtenerHistorialPorPagador', 'suscribirCambiosDePagos']);
    pagosSpy.obtenerHistorialPorPagador.and.resolveTo([]);
    pagosSpy.suscribirCambiosDePagos.and.returnValue(() => {});

    const histSpy = jasmine.createSpyObj<HistorialUnificadoService>('HistorialUnificadoService', ['obtenerHistorial']);
    histSpy.obtenerHistorial.and.resolveTo(emptyHist);

    await TestBed.configureTestingModule({
      imports: [SocioDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: paramMap$.asObservable(), snapshot: { paramMap: paramMap$.value } } },
        { provide: SociosService, useValue: sociosSpy },
        { provide: PagosService, useValue: pagosSpy },
        { provide: HistorialUnificadoService, useValue: histSpy },
        { provide: BeneficiosService, useValue: jasmine.createSpyObj('BeneficiosService', ['obtenerPorSocio']) },
        { provide: PdfGeneratorService, useValue: jasmine.createSpyObj('PdfGeneratorService', ['generarYAbrir', 'generarCopiaHistoricaYAbrir']) },
        { provide: AuthService, useValue: { esAdmin: () => true } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(SocioDetailComponent);
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).textContent).toContain('SOCIO TRES SEIS');

    paramMap$.next(convertToParamMap({ id: '205' }));
    fixture.detectChanges();
    paramMap$.next(convertToParamMap({ id: '36' }));
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();

    resolver205({
      id: 205, dni: '90000205', nombres: 'DOSCIENTOS CINCO', apellidos: 'SOBRESCRITO',
      estado: 'Activo', habilitado: true, fecha_ingreso: '2020-01-01',
      direccion: null, telefono: null, email: null, saldo_a_favor: 0,
      cobro_admin_activo: true, cobro_prev_social_activo: true,
      es_institucional: false, titularidades: [], puesto_vigente: null, almacenes_vigentes: [],
    });
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();

    const txt = ((fixture.nativeElement as HTMLElement).querySelector('aside')?.textContent ?? '').toUpperCase();
    expect(txt).toContain('SOCIO TRES SEIS');
    expect(txt).not.toContain('DOSCIENTOS CINCO');
  });

  it('CA-R3-02 & CA-R3-03: InquilinoDetailComponent descarta visita tardia 205 y primera visita A en secuencia A->B->A', async () => {
    const paramMap$ = new BehaviorSubject(convertToParamMap({ id: '36' }));
    let call36Count = 0;
    let resolver36Viejo!: (v: unknown) => void;
    const p36Viejo = new Promise((res) => { resolver36Viejo = res; });

    const inqSpy = jasmine.createSpyObj<InquilinosService>('InquilinosService', ['cargarDetalle']);
    inqSpy.cargarDetalle.and.callFake((id: number) => {
      if (id === 36) {
        call36Count++;
        if (call36Count === 1) return p36Viejo as never;
        return Promise.resolve({
          id: 36, dni: '00000036', nombres: 'VISITA VIGENTE', apellidos: 'LA ROSA LOPEZ',
          direccion: null, telefono: null, email: null, saldo_a_favor: 0,
          arriendo_vigente: null, almacenes_vigentes: [], historial_arriendos: [],
        } as never);
      }
      return Promise.resolve({
        id: 205, dni: '00000205', nombres: 'DOSCIENTOS CINCO', apellidos: 'INQ',
        direccion: null, telefono: null, email: null, saldo_a_favor: 0,
        arriendo_vigente: null, almacenes_vigentes: [], historial_arriendos: [],
      } as never);
    });

    const pagosSpy = jasmine.createSpyObj<PagosService>('PagosService', ['obtenerHistorialPorPagador', 'cargarDeudasPuesto', 'suscribirCambiosDePagos']);
    pagosSpy.obtenerHistorialPorPagador.and.resolveTo([]);
    pagosSpy.cargarDeudasPuesto.and.resolveTo([]);
    pagosSpy.suscribirCambiosDePagos.and.returnValue(() => {});

    const histSpy = jasmine.createSpyObj<HistorialUnificadoService>('HistorialUnificadoService', ['obtenerHistorial']);
    histSpy.obtenerHistorial.and.resolveTo({ ...emptyHist, persona: { tipo: 'inquilino', id: 36, nombre: 'LA ROSA LOPEZ', dni: '00000036' } });

    await TestBed.configureTestingModule({
      imports: [InquilinoDetailComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: paramMap$.asObservable(), snapshot: { paramMap: paramMap$.value } } },
        { provide: InquilinosService, useValue: inqSpy },
        { provide: PagosService, useValue: pagosSpy },
        { provide: HistorialUnificadoService, useValue: histSpy },
        { provide: PdfGeneratorService, useValue: jasmine.createSpyObj('PdfGeneratorService', ['generarYAbrir', 'generarCopiaHistoricaYAbrir']) },
        { provide: AuthService, useValue: { esAdmin: () => true } },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(InquilinoDetailComponent);
    fixture.detectChanges(); // visita 1 a 36 (lenta)

    paramMap$.next(convertToParamMap({ id: '205' }));
    fixture.detectChanges();
    paramMap$.next(convertToParamMap({ id: '36' })); // visita 2 a 36 (vigente)
    fixture.detectChanges();
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();

    resolver36Viejo({
      id: 36, dni: '00000036', nombres: 'VISITA OBSOLETA UNO', apellidos: 'VIEJO',
      direccion: null, telefono: null, email: null, saldo_a_favor: 0,
      arriendo_vigente: null, almacenes_vigentes: [], historial_arriendos: [],
    });
    await new Promise((r) => setTimeout(r, 0));
    fixture.detectChanges();

    const txt = ((fixture.nativeElement as HTMLElement).querySelector('aside')?.textContent ?? '').toUpperCase();
    expect(txt).toContain('VISITA VIGENTE');
    expect(txt).not.toContain('VISITA OBSOLETA UNO');
    expect(txt).not.toContain('DOSCIENTOS CINCO');
  });
});

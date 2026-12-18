import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/services/auth.service';
import { GestionRecibosService } from '../../../core/services/gestion-recibos.service';
import { PdfGeneratorService } from '../../../core/services/pdf-generator.service';
import { clasificarErrorConsulta } from '../../../shared/utils/errores';
import {
  GestionRecibosComponent,
  rangoInicialRecibosLima,
} from './gestion-recibos.component';

describe('GestionRecibosComponent (FIN-002A.2)', () => {
  let svcMock: jasmine.SpyObj<GestionRecibosService>;

  beforeEach(async () => {
    svcMock = jasmine.createSpyObj<GestionRecibosService>('GestionRecibosService', [
      'listarConceptos',
      'buscarRecibos',
      'obtenerHistorial',
      'registrarReimpresion',
    ]);
    svcMock.listarConceptos.and.resolveTo([]);
    svcMock.buscarRecibos.and.resolveTo([]);

    const authMock = { esAdmin: () => true };
    const pdfMock = jasmine.createSpyObj<PdfGeneratorService>('PdfGeneratorService', ['generarYAbrir']);

    await TestBed.configureTestingModule({
      imports: [GestionRecibosComponent],
      providers: [
        { provide: GestionRecibosService, useValue: svcMock },
        { provide: AuthService, useValue: authMock },
        { provide: PdfGeneratorService, useValue: pdfMock },
      ],
    }).compileComponents();
  });

  it('inicializa con rango de 7 días calendario en America/Lima', () => {
    const r = rangoInicialRecibosLima(new Date('2026-12-18T18:00:00-05:00'));
    expect(r.fecha_desde).toBe('2026-12-12');
    expect(r.fecha_hasta).toBe('2026-12-18');

    const fix = TestBed.createComponent(GestionRecibosComponent);
    const comp = fix.componentInstance;
    expect(comp.filtros().fecha_desde).toBeTruthy();
    expect(comp.filtros().fecha_hasta).toBeTruthy();
  });

  it('limpiarFiltros restablece rango válido de 7 días y vuelve a consultar', () => {
    const fix = TestBed.createComponent(GestionRecibosComponent);
    const comp = fix.componentInstance;
    comp.filtros.update(f => ({ ...f, codigo: 'RIB-123', fecha_desde: '', fecha_hasta: '' }));
    comp.limpiarFiltros();
    expect(comp.filtros().codigo).toBe('');
    expect(comp.filtros().fecha_desde).toBeTruthy();
    expect(comp.filtros().fecha_hasta).toBeTruthy();
    expect(svcMock.buscarRecibos).toHaveBeenCalled();
  });

  it('permite buscar recibos antiguos con filtro específico sin fechas', async () => {
    const fix = TestBed.createComponent(GestionRecibosComponent);
    const comp = fix.componentInstance;
    comp.filtros.update(f => ({ ...f, codigo: 'RIB-20260105-000010', fecha_desde: '', fecha_hasta: '' }));
    await comp.buscar();
    expect(comp.estadoConsulta()).toBe('sin_coincidencias');
    expect(comp.errorGeneral()).toBeNull();
    expect(svcMock.buscarRecibos).toHaveBeenCalled();
  });

  it('rechaza consulta vacía sin fechas ni filtro específico (filtros_invalidos)', async () => {
    const fix = TestBed.createComponent(GestionRecibosComponent);
    const comp = fix.componentInstance;
    comp.filtros.update(f => ({ ...f, codigo: '', pagador: '', puesto: '', fecha_desde: '', fecha_hasta: '' }));
    await comp.buscar();
    expect(comp.estadoConsulta()).toBe('filtros_invalidos');
    expect(comp.errorGeneral()).toContain('Indique un rango de fechas');
    expect(svcMock.buscarRecibos).not.toHaveBeenCalled();
  });

  it('diferencia timeout (57014) de error de conexión y nunca muestra mensaje de sin coincidencias junto al error', async () => {
    svcMock.buscarRecibos.and.rejectWith(new Error('canceling statement due to statement timeout (57014)'));
    const fix = TestBed.createComponent(GestionRecibosComponent);
    const comp = fix.componentInstance;
    fix.detectChanges();
    await fix.whenStable();
    fix.detectChanges();

    expect(comp.estadoConsulta()).toBe('timeout');
    expect(comp.errorGeneral()).toContain('tiempo de espera');
    const html = fix.nativeElement.textContent as string;
    expect(html).not.toContain('No se encontraron recibos para los filtros indicados');
  });

  it('clasifica correctamente códigos PostgREST (57014, 42501), conexión y servidor', () => {
    expect(clasificarErrorConsulta(Object.assign(new Error('Query canceled'), { code: '57014' })).tipo).toBe('timeout');
    expect(clasificarErrorConsulta(Object.assign(new Error('Denied'), { code: '42501' })).tipo).toBe('error_autorizacion');
    expect(clasificarErrorConsulta(new Error('TypeError: Failed to fetch')).tipo).toBe('error_conexion');
    expect(clasificarErrorConsulta(new Error('permission denied for function rpc_buscar_recibos')).tipo).toBe('error_autorizacion');
    expect(clasificarErrorConsulta(new Error('Internal server error 500')).tipo).toBe('error_servidor');
  });
});

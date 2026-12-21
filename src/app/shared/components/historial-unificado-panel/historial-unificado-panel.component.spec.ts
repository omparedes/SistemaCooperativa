import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  HistorialUnificadoPanelComponent,
  LEYENDA_COPIA_HISTORICA,
} from './historial-unificado-panel.component';
import { RegistroHistorialUnificado } from '../../../core/services/historial-unificado.service';
import { PdfGeneratorService } from '../../../core/services/pdf-generator.service';

describe('HistorialUnificadoPanelComponent', () => {
  let fixture: ComponentFixture<HistorialUnificadoPanelComponent>;
  let component: HistorialUnificadoPanelComponent;
  let pdfSpy: jasmine.SpyObj<PdfGeneratorService>;

  const regHistorico: RegistroHistorialUnificado = {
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
    observacion: 'Caso real de referencia',
    fuente_documento: 'Talonario físico enero 2026',
    version_actual: 1,
    pagador_nombre: 'LA ROSA LOPEZ MARGARITA LILIANA',
    pagador_dni: '00000036',
    conceptos: [
      { concepto: 'Luz', periodo_anio: 2025, periodo_mes: 11, monto: 89.9, metodo_pago: 'Transferencia', referencia_bancaria: null },
      { concepto: 'Agua', periodo_anio: 2025, periodo_mes: 11, monto: 5, metodo_pago: 'Transferencia', referencia_bancaria: null },
    ],
  };

  const regErpVigente: RegistroHistorialUnificado = {
    uid: 'ERP:100',
    origen: 'ERP',
    origen_id: 100,
    fecha_efectiva: '2026-01-05',
    fecha_registro: '2026-01-05T15:00:00Z',
    documento_codigo: 'RIB-20260605-003056',
    talonario_codigo: null,
    importe: 1000,
    monto_saldo_favor_aplicado: 0,
    metodo_pago: 'Transferencia',
    referencia_bancaria: 'EB01-6615',
    estado: 'VIGENTE',
    anulado: false,
    motivo_anulacion: null,
    atribucion_estado: 'VERIFICADA',
    puesto_id: 157,
    codigo_puesto: '61-E',
    pago_erp_vinculado_id: null,
    pago_erp_vinculado_codigo: null,
    observacion: null,
    fuente_documento: null,
    version_actual: 1,
    pagador_nombre: 'LA ROSA LOPEZ MARGARITA LILIANA',
    pagador_dni: '00000036',
    conceptos: [
      { concepto: 'Alquiler', periodo_anio: 2026, periodo_mes: 1, monto: 1000, metodo_pago: 'Transferencia', referencia_bancaria: 'EB01-6615' },
    ],
  };

  beforeEach(async () => {
    pdfSpy = jasmine.createSpyObj<PdfGeneratorService>('PdfGeneratorService', ['generarCopiaHistoricaYAbrir']);
    pdfSpy.generarCopiaHistoricaYAbrir.and.resolveTo();

    await TestBed.configureTestingModule({
      imports: [HistorialUnificadoPanelComponent],
      providers: [
        provideRouter([]),
        { provide: PdfGeneratorService, useValue: pdfSpy },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(HistorialUnificadoPanelComponent);
    component = fixture.componentInstance;
  });

  it('muestra contadores diferenciados, atribucion SIN_PUESTO y cero acciones financieras en historicos', () => {
    fixture.componentRef.setInput('registros', [regErpVigente, regHistorico]);
    fixture.componentRef.setInput('contadores', {
      erp_vigentes: 28,
      erp_anulados: 4,
      erp_total: 32,
      historicos_total: 1,
      historicos_reconocidos: 1,
      historicos_conciliados: 0,
      historicos_pendientes: 0,
      historicos_anulados: 0,
      total: 33,
    });
    fixture.componentRef.setInput('puedeAnularErp', true);
    fixture.componentRef.setInput('puedeEditarErp', true);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('ERP vigentes: 28');
    expect(text).toContain('ERP anulados: 4');
    expect(text).toContain('Históricos: 1');
    expect(text).toContain('INQ-003165');
    expect(text).toContain('SIN_PUESTO');
    expect(text).toContain('S/ 94.90');

    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    // Fila ERP tiene Editar y Anular
    expect(rows[0].textContent).toContain('Editar');
    expect(rows[0].textContent).toContain('Anular');
    // Fila Historica NO tiene Editar ni Anular ni Cobrar
    expect(rows[1].textContent).not.toContain('Editar');
    expect(rows[1].textContent).not.toContain('Anular');
    expect(rows[1].textContent).not.toContain('Cobrar');
    expect(rows[1].textContent).toContain('Ver detalle');
    expect(rows[1].textContent).toContain('Copia PDF');
  });

  it('abre modal historico con la leyenda obligatoria y dispara copia PDF', async () => {
    fixture.componentRef.setInput('registros', [regHistorico]);
    fixture.detectChanges();

    component.verDetalleHistorico(regHistorico);
    fixture.detectChanges();

    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain(LEYENDA_COPIA_HISTORICA);

    await component.imprimirCopiaHistorica(regHistorico);
    expect(pdfSpy.generarCopiaHistoricaYAbrir).toHaveBeenCalledWith(regHistorico);
  });

  it('emite cambio de filtro al pulsar Todos / Pagos ERP / Historicos', () => {
    const emitted: string[] = [];
    component.filtroChange.subscribe((f) => emitted.push(f));
    fixture.detectChanges();

    const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll('button');
    buttons[1].click();
    buttons[2].click();
    expect(emitted).toEqual(['erp', 'historico']);
  });

  it('FIN-A1-01: muestra paginacion para 205 registros y emite cambio de pagina', () => {
    const pages: number[] = [];
    component.paginaChange.subscribe((p) => pages.push(p));

    fixture.componentRef.setInput('registros', [regErpVigente]);
    fixture.componentRef.setInput('contadores', {
      erp_vigentes: 205,
      erp_anulados: 0,
      erp_total: 205,
      historicos_total: 0,
      historicos_reconocidos: 0,
      historicos_conciliados: 0,
      historicos_pendientes: 0,
      historicos_anulados: 0,
      total: 205,
    });
    fixture.componentRef.setInput('pagina', 1);
    fixture.componentRef.setInput('tamanoPagina', 50);
    fixture.detectChanges();

    expect(component.totalPaginas()).toBe(5);
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('Página 1 de 5');
    expect(text).toContain('de 205 registros');

    component.irPagina(2);
    expect(pages).toEqual([2]);
  });

  it('FIN-A1-04: usa reciboId inequivoco en el enlace al modulo historico', () => {
    fixture.componentRef.setInput('registros', [regHistorico]);
    fixture.detectChanges();

    const link = (fixture.nativeElement as HTMLElement).querySelector('tbody tr a') as HTMLAnchorElement | null;
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toContain('reciboId=2');
    expect(link?.getAttribute('href')).not.toContain('q=');
  });

  it('FIN-A1-05: emite evento recargar al pulsar Actualizar', () => {
    let calls = 0;
    component.recargar.subscribe(() => calls++);
    fixture.detectChanges();

    const btn = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button'))
      .find((b) => b.textContent?.includes('Actualizar'));
    expect(btn).toBeTruthy();
    btn?.click();
    expect(calls).toBe(1);
  });
});

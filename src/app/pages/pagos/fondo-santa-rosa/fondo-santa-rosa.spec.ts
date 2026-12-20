import { TestBed } from '@angular/core/testing';
import * as XLSX from 'xlsx';
import { ExcelExportService, HojaExcel } from '../../../core/services/excel-export.service';
import { FondoSantaRosaComponent } from './fondo-santa-rosa.component';
import { FilaFondo, FondoSantaRosaService, PanelFondo, SolicitudFondoIncierta } from './fondo-santa-rosa.service';

const panel: PanelFondo = {
  fecha_lima: '2026-12-19',
  revision: '5',
  custodias: [{ id: 1, nombre: 'Custodia de prueba', moneda: 'PEN', medio: 'EFECTIVO', saldo: 1100 }],
  origenes: [{ id: 1, nombre: 'Libro de prueba' }],
  saldos: [
    { moneda: 'PEN', custodias: 1, confirmadas: 1, saldo: 1100, movimientos: 2 },
    { moneda: 'USD', custodias: 0, confirmadas: 0, saldo: null, movimientos: 0 },
  ],
};
const movimiento: FilaFondo = {
  entidad: 'MOVIMIENTO', id: 2, fecha: '2026-12-19', registrado_at: '2026-12-19T19:00:00Z', moneda: 'PEN',
  custodia: 'Custodia de prueba', medio: 'EFECTIVO', tipo: 'DONACION', estado: 'CONFIRMADO', importe: 300,
  efecto: 300, anterior: null, reconocido: null, esperado: null, nuevo: null, contado: null, diferencia: null,
  origen: 'Libro de prueba', responsable: 'Operador de prueba', aprobador: 'Aprobador de prueba',
  referencia: 'Libro A · fila 1', concepto: 'Donación anónima de prueba', beneficiario: null, evidencia: null, periodo_desde: '2026-12-19', vinculo: null,
};
const recuento: FilaFondo = {
  ...movimiento, entidad: 'RECUENTO', tipo: 'RECUENTO', estado: 'DOCUMENTADO', importe: null, efecto: null,
  anterior: 1000, reconocido: 300, esperado: 1300, nuevo: 0, contado: 1300, diferencia: 0,
  referencia: 'Acta de recuento de prueba', concepto: 'Recuento físico',
};
const egreso: FilaFondo = {
  ...movimiento, id: 3, tipo: 'EGRESO', efecto: -200, importe: 200, referencia: 'Orden 02', concepto: 'Egreso aprobado de prueba',
};

async function foto(nombre: string): Promise<void> {
  const prueba = window as Window & { __karma__?: { config?: { args?: string[] } }; __fin005Captura?: string | null };
  if (!prueba.__karma__?.config?.args?.includes('fin005-capturas')) return;
  prueba.__fin005Captura = nombre;
  await new Promise(resolve => setTimeout(resolve, 1000));
  prueba.__fin005Captura = null;
}

function respuesta(accion: string, datos: object = {}): unknown {
      if (accion === 'panel') return panel;
      if (accion === 'saldo_corte') return panel.saldos;
      if (accion === 'listado') return (datos as { entidad?: string }).entidad === 'MOVIMIENTO' ? [egreso, movimiento]
        : (datos as { entidad?: string }).entidad === 'RECUENTO' ? [recuento] : [];
      if (accion === 'reportes') return [{ periodo: '2026-12-14', corte: 'week', moneda: 'PEN',
        aperturas: 1000, recaudacion: 300, egresos: 200, compensacion_neta: null, recuentos: 1,
        diferencias: 0, diferencias_indeterminadas: 0, referencias: 0, pendientes: 0 }];
      return [];
}

const responder = async <T>(accion: string, datos?: object): Promise<T> => respuesta(accion, datos) as T;

describe('FIN-005 Fondo Santa Rosa', () => {
  let servicio: jasmine.SpyObj<FondoSantaRosaService>;
  let excel: jasmine.SpyObj<ExcelExportService>;
  const montar = async (habilitado = false, instalacionPasiva = false) => {
    servicio = jasmine.createSpyObj('FondoSantaRosaService', ['acceso', 'llamar']);
    excel = jasmine.createSpyObj('ExcelExportService', ['exportar']);
    servicio.acceso.and.resolveTo({ consultar: true, registrar: !instalacionPasiva, aprobar: false, habilitado });
    const saldos = panel.saldos.map(x => ({ ...x, saldo: null, confirmadas: 0, custodias: 0, movimientos: 0 }));
    servicio.llamar.and.callFake(async <T>(accion: string, datos?: object): Promise<T> => {
      if (!instalacionPasiva) return responder<T>(accion, datos);
      if (accion === 'panel') return { ...panel, revision: '0', custodias: [], origenes: [], saldos } as T;
      if (accion === 'saldo_corte') return saldos as T;
      return [] as T;
    });
    TestBed.configureTestingModule({ providers: [
      { provide: FondoSantaRosaService, useValue: servicio }, { provide: ExcelExportService, useValue: excel },
    ] });
    const fixture = TestBed.createComponent(FondoSantaRosaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  };

  it('muestra PEN y USD por separado y bloquea los formularios en modo suspendido', async () => {
    const f = await montar();
    const page: HTMLElement = f.nativeElement;
    expect(page.textContent).toContain('Escrituras suspendidas');
    expect(page.textContent).toContain('Saldo pendiente de confirmar');
    expect(page.textContent).toContain('1,100.00');
    expect([...page.querySelectorAll('button')].find(x => x.textContent?.trim() === 'Preparar apertura')?.disabled).toBeTrue();
    await foto('01_resumen');
  });

  it('muestra saldo pendiente para ambas monedas en una instalación pasiva vacía', async () => {
    const f = await montar(false, true);
    const page: HTMLElement = f.nativeElement;
    for (const moneda of ['PEN', 'USD']) {
      const tarjeta = page.querySelector('[aria-label="Saldo ' + moneda + '"]');
      expect(tarjeta?.textContent).toContain('Saldo pendiente de confirmar');
      expect(tarjeta?.textContent).toContain('Sin movimientos confirmados');
      expect(tarjeta?.textContent).not.toContain('0.00');
    }
    expect(f.componentInstance.puedeRegistrar()).toBeFalse();
    expect(page.querySelectorAll('nav button').length).toBe(7);
    await foto('08_instalacion_pasiva');
    f.componentInstance.vista.set('reportes');
    f.detectChanges();
    expect(page.textContent).toContain('Sin registros en el período.');
  });

  it('distingue recaudación, recuento, egreso y evidencias en las vistas', async () => {
    const f = await montar();
    f.componentInstance.vista.set('donaciones');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain(movimiento.concepto);
    await foto('02_donaciones');
    f.componentInstance.vista.set('recuentos');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain(recuento.referencia);
    expect(f.nativeElement.textContent).toContain('1,300.00');
    await foto('03_recuentos');
    f.componentInstance.vista.set('egresos');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain(egreso.concepto);
    await foto('04_egresos');
    f.componentInstance.vista.set('historial');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Referencias documentales');
    await foto('05_historial');
    f.componentInstance.vista.set('diferencias');
    f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Sin eventos de auditoría');
    await foto('06_auditoria');
  }, 12000);

  it('prepara Excel con hojas separadas y mantiene el recuento fuera del saldo', async () => {
    const f = await montar();
    f.componentInstance.vista.set('reportes');
    f.detectChanges();
    await foto('07_reportes');
    await f.componentInstance.exportar();
    const [, hojas] = excel.exportar.calls.mostRecent().args;
    const libro = XLSX.utils.book_new();
    for (const hoja of hojas as HojaExcel[]) {
      XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(hoja.filas), hoja.nombre);
    }
    const vuelta = XLSX.read(XLSX.write(libro, { type: 'array', bookType: 'xlsx' }), { type: 'array' });
    expect(vuelta.SheetNames).toContain('Anual');
    expect(vuelta.Sheets['Semanal']['D2'].v).toBe(300);
    expect(vuelta.Sheets['Recuentos y diferencias']['I2'].v).toBe(1300);
    expect(vuelta.Sheets['Saldo al corte']['B2'].v).toBe(1100);
    expect(vuelta.Sheets['Egresos']['H2'].v).toBe(200);
  });

  it('conserva la solicitud original al reintentar una respuesta incierta', async () => {
    const f = await montar(true);
    let intentos = 0;
    const claves: string[] = [];
    servicio.llamar.and.callFake(async <T>(accion: string, datos?: object, clave?: string): Promise<T> => {
      if (accion !== 'donacion') return responder<T>(accion, datos);
      claves.push(clave ?? '');
      if (!intentos++) throw new SolicitudFondoIncierta('Respuesta incierta');
      return { id: 4 } as T;
    });
    f.componentInstance.abrir('donacion');
    const form = f.componentInstance.formulario!;
    form.custodia = 1;
    form.origen = 1;
    form.referencia = 'Libro de prueba';
    form.concepto = 'Donación de prueba';
    form.importe = '300';
    await f.componentInstance.guardar(form);
    expect(f.componentInstance.incierta()).not.toBeNull();
    await f.componentInstance.reintentar();
    expect(f.componentInstance.incierta()).toBeNull();
    expect(claves[0]).toBe(claves[1]);
  });
});

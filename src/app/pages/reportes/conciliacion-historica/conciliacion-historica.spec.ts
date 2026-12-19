import { TestBed } from '@angular/core/testing';
import * as xlsx from 'xlsx';
import { ConciliacionHistoricaComponent } from './conciliacion-historica.component';
import { ConciliacionHistoricaService, Expediente, Fuente, Panel, Referencia } from './conciliacion-historica.service';

const junio = { mes: 6, estado: 'VIGENTE', moneda: 'PEN', cantidad: 2, importe: 875, diferencias: 0 };
const fuentes: Fuente[] = [
  { ...junio, fuente: 'RIB', origen: 'PAGOS', naturaleza: 'MONETARIA', cantidad: 32, importe: 2780.50 },
  { ...junio, fuente: 'RIB', origen: 'PAGOS', naturaleza: 'APLICACION_SALDO', importe: 52.80 },
  { ...junio, fuente: 'FISICOS', origen: 'RECIBOS_HISTORICOS', naturaleza: 'DOCUMENTAL', importe: 305,
    estado: 'CONCILIADO_EXISTENTE', cantidad: 20 },
  { ...junio, fuente: 'REGULARIZACIONES', origen: 'RECIBOS_HISTORICOS', naturaleza: 'INFORMATIVA',
    importe: 500, cantidad: 1, estado: 'REGISTRADO_PENDIENTE' },
  { ...junio, fuente: 'ABONOS_TARJETA', origen: 'RECAUDACION_ABONOS', naturaleza: 'ABONO_ERP', importe: 500 },
  { ...junio, fuente: 'BANCO', origen: 'FIN002B', naturaleza: 'RECAUDACION_DEPOSITADA', importe: 875, cantidad: 1,
    estado: 'PENDIENTE', diferencias: 1 },
  { ...junio, fuente: 'TRASLADOS', origen: 'FIN002B', naturaleza: 'TRASLADO_INTERNO', moneda: 'USD', importe: 130,
    cantidad: 1 },
  { ...junio, fuente: 'EGRESOS', origen: 'FIN002B', naturaleza: 'REFERENCIAL', estado: 'CONTRASTE_MODIFICADA',
    importe: 87, cantidad: 1 },
];
const panel: Panel = {
  meses: Array.from({ length: 12 }, (_, i) => ({
    mes: i + 1, digitados: i === 5 ? 25 : 0, revisados: i === 5 ? 20 : 0, pendientes: i === 5 ? 5 : 0,
    esperado: i === 5 ? 30 : null, importe_cierre: i === 5 ? 410 : null,
    diferencia_importe: i === 5 ? 105 : null, diferencia_cantidad: i === 5 ? 5 : null,
    avance_digitacion: i === 5 ? 83.3 : null, avance_revision: i === 5 ? 80 : null,
  })),
  fuentes,
  metas: [],
  fechas: [{ fuente: 'REGULARIZACIONES', origen: 'RECIBOS_HISTORICOS', estado: 'REGISTRADO_PENDIENTE',
    mes_efectivo: '2026-06-01', mes_digitacion: '2026-12-01', periodo: '2026-05', cantidad: 1 }],
  referencias: [],
};
const grupo = { grupo: '2026-06-1101', cantidad: 2, estado: 'DISTINTAS', version: 1, desactualizado: true,
  confianza: 'BAJA', motivo: 'Referencias distintas' };
const expediente: Expediente = {
  ...grupo, huella: 'version-operativa-sintetica',
  pagos: [1101, 1102].map((id, i) => ({
    id, codigo: 'RIB-20260615-00' + id, pagador: 'Socio sintético', identidad: 'SOC:1', puesto: 'PUESTO-PRUEBA',
    metodo: 'Transferencia', origen: 'RIB', fecha_efectiva: '2026-06-15T23:30:00', fecha_creacion: '2026-06-16T08:00:00',
    anulado: i ? '2026-12-05T11:03:00' : null, moneda: 'PEN', importe: 40, saldo_aplicado: 0, excedente: 0,
    referencia: 'COTEJO-PRUEBA-' + id, observacion: null, version_actual: 1,
    lineas: [{ id, concepto: 'Cuota mensual', anio: 2026, mes: 4, importe_aplicado: 40, importe_deuda: 40,
      anulado: null, version_sustituta: null }],
    folios: [{ talonario: 'TAL-PRUEBA', serie: 'S', folio: '007', fecha: '2026-06-15', estado: 'CONCILIADO_EXISTENTE', version: 1 }],
    versiones: [{ version: 1, evento: 'EMISION', fecha: '2026-06-16T08:00:00' }], reversiones: [],
  })),
  historial: [{ version: 1, estado: 'DISTINTAS', observacion: 'Dos referencias distintas',
    evidencia: 'Estado de cuenta sintético', actor: 'administrador-sintetico', registrado_at: '2026-12-02T10:30:00-05:00' }],
};

async function foto(nombre: string): Promise<void> {
  const w = window as Window & { __karma__?: { config?: { args?: string[] } }; __fin003a2Captura?: string | null };
  if (!w.__karma__?.config?.args?.includes('fin003a2-capturas')) return;
  w.__fin003a2Captura = nombre;
  await new Promise(resolve => setTimeout(resolve, 1900));
  w.__fin003a2Captura = null;
}

describe('FIN-003A.2 Conciliación Histórica', () => {
  it('recorre panel, diferencias, cierre y expediente en Chromium', async () => {
    let referencia: Referencia | null = null;
    const consultar = jasmine.createSpy('consultar').and.callFake(async (accion: string, datos: object = {}) => {
      switch (accion) {
        case 'panel': return panel;
        case 'diferencias': return [{ ...fuentes[5], id: 17, fecha: '2026-06-12', digitacion: '2026-12-04',
          periodo: '2026-06', referencia: 'DEP-PRUEBA-17', diferencia: 'POSIBLE_FALTANTE' }];
        case 'cierres': return referencia ? [referencia] : [];
        case 'guardar_cierre':
          referencia = { ...(datos as Referencia), clave: 'cierre-sintetico', version: 1, actor: 'administrador-sintetico',
            registrado_at: '2026-12-06T11:00:00-05:00' };
          return referencia;
        case 'historial_cierre': return referencia ? [referencia] : [];
        case 'grupos': return [grupo];
        case 'expediente': return expediente;
        case 'guardar_expediente':
          return { ...expediente, estado: 'INSUFICIENTE', version: 2, desactualizado: false };
        default: throw new Error('Consulta inesperada');
      }
    });
    TestBed.configureTestingModule({ providers: [{ provide: ConciliacionHistoricaService, useValue: { consultar } }] });
    const fixture = TestBed.createComponent(ConciliacionHistoricaComponent);
    const root: HTMLElement = fixture.nativeElement;
    const estable = async () => { fixture.detectChanges(); await fixture.whenStable(); fixture.detectChanges(); };
    const boton = (texto: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)!;
    const escribir = (name: string, value: string) => {
      const input = root.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[name="${name}"]`)!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    };
    await estable();
    expect(consultar.calls.allArgs()).toEqual([['panel']]);
    expect(root.textContent).toContain('No determinado');
    expect(root.textContent).toContain('Diciembre');
    expect(fixture.componentInstance.cuadro()[5].ribVigentes).toBe(32);
    await foto('01_panel_anual');
    boton('Junio').click();
    await estable();
    expect(root.textContent).toContain('Resumen de Junio');
    const libro = fixture.componentInstance.libro(panel, xlsx);
    const leido = xlsx.read(xlsx.write(libro, { bookType: 'xlsx', type: 'array' }), { type: 'array' });
    expect(leido.SheetNames.length).toBe(11);
    expect(xlsx.utils.sheet_to_json(leido.Sheets['RIB MONETARIA'])).toEqual([jasmine.objectContaining({ Importe: 2780.50 })]);
    expect(xlsx.utils.sheet_to_json(leido.Sheets['RIB APLICACION_SALDO'])).toEqual([jasmine.objectContaining({ Importe: 52.80 })]);
    expect(xlsx.utils.sheet_to_json(leido.Sheets['EGRESOS REFERENCIAL']))
      .toEqual([jasmine.objectContaining({ Importe: 87, Estado: 'Referencia modificada' })]);
    expect(xlsx.utils.sheet_to_json(leido.Sheets[leido.SheetNames.find(n => n.startsWith('TRASLADOS'))!]))
      .toEqual([jasmine.objectContaining({ Moneda: 'USD', Importe: 130 })]);

    boton('Diferencias').click();
    await estable();
    expect(root.textContent).toContain('DEP-PRUEBA-17');
    expect(root.textContent).toContain('Posible faltante');
    await foto('02_diferencias');

    boton('Referencias de cierre').click();
    await estable();
    boton('Nueva referencia').click();
    await estable();
    escribir('alcance', 'Talonarios de administración');
    escribir('documento', 'Informe mensual sintético');
    escribir('evidencia', 'Archivo de capacitación, página 1');
    escribir('importe', '0');
    await estable();
    boton('Guardar referencia').click();
    await estable();
    expect(consultar).toHaveBeenCalledWith('guardar_cierre', jasmine.objectContaining({ mes: 6, importe: 0, esperado: null }));
    expect(root.textContent).toContain('Referencia guardada');
    await foto('03_referencia_versionada');

    boton('Expedientes').click();
    await estable();
    escribir('pagador', 'Socio');
    boton('Buscar').click();
    await estable();
    expect(consultar).toHaveBeenCalledWith('grupos', jasmine.objectContaining({ mes: 6, pagador: 'Socio' }));
    boton(grupo.grupo).click();
    await estable();
    expect(root.textContent).toContain('La evidencia operativa cambió');
    expect(root.textContent).toContain('2026-06-15 23:30');
    expect(root.textContent).toContain('Cuota mensual');
    root.querySelector('#expediente')?.scrollIntoView({ block: 'start' });
    await foto('04_expediente');
    const resultado = root.querySelector<HTMLSelectElement>('[name="resultado"]')!;
    resultado.value = 'INSUFICIENTE';
    resultado.dispatchEvent(new Event('change'));
    escribir('observacion', 'Revisión sintética posterior a la anulación');
    await estable();
    boton('Guardar revisión').click();
    await estable();
    expect(consultar).toHaveBeenCalledWith('guardar_expediente', jasmine.objectContaining({
      estado: 'INSUFICIENTE', version: 1, huella: expediente.huella,
    }));
    expect(root.textContent).toContain('Revisión documental guardada');
  }, 30_000);

  it('distingue conexión no disponible de una respuesta con cero coincidencias', async () => {
    const consultar = jasmine.createSpy().and.callFake(async (accion: string) => {
      if (accion === 'diferencias') throw new Error('Compruebe la conexión');
      return accion === 'panel' ? panel : [];
    });
    TestBed.configureTestingModule({ providers: [{ provide: ConciliacionHistoricaService, useValue: { consultar } }] });
    const fixture = TestBed.createComponent(ConciliacionHistoricaComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await fixture.componentInstance.cambiarVista('diferencias');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Compruebe la conexión');
    expect(fixture.nativeElement.textContent).not.toContain('No hay diferencias documentales');
    await fixture.componentInstance.cambiarVista('grupos');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No se encontraron grupos');
  });
});

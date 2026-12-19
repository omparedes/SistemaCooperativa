import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import * as XLSX from 'xlsx';
import { OperacionesHistoricasComponent } from './operaciones-historicas.component';
import { Captura, Documento, Estado, OperacionesHistoricasService, Resultado } from './operaciones-historicas.service';

const catalogos = {
  habilitado: true, rol: 'Administrador', conceptos: [{ id: 1, nombre: 'Parqueo' }],
  categorias: [{ id: 1, nombre: 'Servicios generales' }],
  cuentas: [{ id: 1, nombre: 'Banco sintético · 0012', moneda: 'PEN' }, { id: 2, nombre: 'Banco sintético · 0038', moneda: 'PEN' }],
};
const filas: Documento[] = [];

function crear(p: Captura): Documento {
  return {
    id: filas.length + 1, ...p, importe: p.importe!, estado: 'PENDIENTE',
    periodo: p.periodo + '-01', version: 1, operador: 'Digitadora de prueba', digitado_at: '2026-02-05T13:00:00-05:00',
    concepto: p.tipo === 'INGRESO' ? 'Parqueo' : null, categoria: p.tipo === 'EGRESO' ? 'Servicios generales' : null,
    cuenta: p.tipo === 'BANCO' ? 'Banco sintético · 0012' : null,
    cuenta_destino: p.tipo === 'BANCO' ? 'Banco sintético · 0038' : null, contraste: null, vigencia_contraste: null,
    datos: { referencia: p.referencia, ubicacion_fuente: p.ubicacion_fuente, medio: p.medio, evidencia: p.evidencia, observaciones: p.observaciones,
      subcategoria: p.subcategoria, beneficiario: p.beneficiario, tipo_respaldo: p.tipo_respaldo,
      procedencia: p.procedencia, referencia_bancaria: p.referencia_bancaria, operacion: p.operacion },
    posible_faltante: false, coincidencias: p.tipo === 'INGRESO' ? 1 : 0,
  };
}

function resultado(): Resultado {
  return {
    total: filas.length, items: filas,
    resumen: filas.map(r => ({ tipo: r.tipo, clasificacion: r.clasificacion, moneda: r.moneda, estado: r.estado, cantidad: 1,
      importe_documental: r.importe, por_revisar: r.estado === 'CONTRASTE' ? 0 : r.importe,
      posibles_faltantes: r.posible_faltante ? r.importe : 0, contrastes_con_diferencia: r.contraste ? 1 : 0,
      documental_contrastado: r.contraste ? r.importe : 0 })),
    erp: filas.some(r => r.contraste) ? [{ moneda: 'PEN', importe_erp: 122, operaciones_erp: 1,
      categoria_referencia: 'OPERACION_FINANCIERA', vigencia: 'MODIFICADA' }] : [],
    avance: filas.map(r => ({ dia: '2026-02-05', mes: '2026-02', operador: r.operador,
      operador_id: 'sintetico-1', tipo: r.tipo, estado: r.estado, cantidad: 1 })),
  };
}

const indicio = { id: 500, origen: 'INGRESOS_INTERNOS', fecha: '2026-02-04', importe: 122, moneda: 'PEN' as const,
  referencia: null, categoria_referencia: 'OPERACION_FINANCIERA' as const,
  naturaleza: 'Importe operativo observado', saldo_aplicado: null, descripcion: 'Parqueo sintético', anulado: false, coincidencia: 'FECHA_E_IMPORTE' as const };

describe('FIN-002B Operaciones históricas', () => {
  beforeEach(() => filas.splice(0));

  function montar(sobrescribir: object = {}) {
    const servicio = {
      catalogos: async () => catalogos,
      listar: async () => resultado(),
      guardar: async (p: Captura) => {
        const d = crear(p);
        filas.push(d);
        return d;
      },
      detalle: async (id: number) => {
        const documento = filas.find(f => f.id === id)!;
        return { documento, indicios: documento.tipo === 'INGRESO' ? [indicio] : [], versiones: [{
          version: documento.version, evento: documento.version === 1 ? 'ALTA' : 'REVISION',
          motivo: 'Verificación sintética', operador: documento.operador, registrado_at: documento.digitado_at,
        }] };
      },
      revisar: async (d: Documento, estado: Estado) => {
        const siguiente = { ...d, estado, version: d.version + 1, contraste: estado === 'CONTRASTE' ? indicio : null,
          vigencia_contraste: estado === 'CONTRASTE' ? 'MODIFICADA' as const : null };
        filas[filas.findIndex(f => f.id === d.id)] = siguiente;
        return siguiente;
      },
      ...sobrescribir,
    };
    TestBed.configureTestingModule({
      providers: [{ provide: OperacionesHistoricasService, useValue: servicio }, provideRouter([])],
    });
    return TestBed.createComponent(OperacionesHistoricasComponent);
  }

  it('recorre en Chromium captura, contraste documental y Excel separado', async () => {
    const f = montar();
    const root: HTMLElement = f.nativeElement;
    const actualizar = async () => { f.detectChanges(); await f.whenStable(); f.detectChanges(); };
    const click = (s: string) => {
      const el = [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === s);
      expect(el).withContext(s).toBeTruthy();
      el!.click();
    };
    const escribir = (campo: string, valor: string) => {
      const el = root.querySelector<HTMLInputElement>('input[name="'+campo+'"]')!;
      expect(el).withContext(campo).toBeTruthy();
      el.value = valor;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    const elegir = (campo: string, buscar: string) => {
      const el = root.querySelector<HTMLSelectElement>('select[name="'+campo+'"]')!;
      const opcion = [...el.options].find(o => o.textContent?.includes(buscar));
      expect(opcion).withContext(campo).toBeTruthy();
      el.value = opcion!.value;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const foto = async (nombre: string) => {
      const target = window as Window & { __fin002bCaptura?: string };
      const params = (window as Window & { __karma__?: { config: { args?: string[] } } }).__karma__?.config.args;
      if (!params?.includes('fin002b-capturas')) return;
      target.__fin002bCaptura = nombre;
      await new Promise<void>(resolve => setTimeout(resolve, 1800));
    };

    await actualizar();
    escribir('fecha', '2026-02-04');
    escribir('importe', '125.50');
    escribir('referencia', 'P-0071');
    escribir('fuente', 'Planilla de parqueo de febrero');
    escribir('descripcion', 'Parqueo del turno de la mañana');
    await actualizar();
    await foto('01_captura_ingreso');
    click('Guardar documento');
    await actualizar();
    expect(filas[0].tipo).toBe('INGRESO');
    expect(root.textContent).toContain('Posibles coincidencias');
    click('Seleccionar');
    escribir('motivoRevision', 'Planilla cotejada con respaldo');
    await actualizar();
    click('Confirmar revisión');
    await actualizar();
    expect(root.textContent).toContain('Diferencia de importes por explicar');
    expect(root.textContent).toContain('3.50');
    await foto('02_revision_contraste');

    click('Captura');
    await actualizar();
    elegir('tipo','Egresos');
    await actualizar();
    elegir('categoria','Servicios generales');
    escribir('fecha','2026-02-05');
    escribir('importe','80');
    escribir('beneficiario','Proveedor de prueba');
    escribir('fuente','Comprobante sintético');
    escribir('ubicacion','Página 2, fila 7');
    escribir('descripcion','Material de limpieza');
    await actualizar();
    await foto('05_captura_egreso');
    click('Guardar documento');
    await actualizar();
    expect(filas[1].tipo).toBe('EGRESO');

    click('Captura');
    await actualizar();
    elegir('tipo','Bancos');
    await actualizar();
    elegir('operacion','Transferencia');
    elegir('claseBanco','Traslado entre cuentas propias');
    elegir('cuenta','0012');
    await actualizar();
    elegir('cuentaDestino','0038');
    escribir('fecha','2026-02-06');
    escribir('importe','300');
    escribir('fuente','Estado de cuenta de prueba');
    escribir('ubicacion','Página 2, línea 9');
    escribir('descripcion','Traslado entre cuentas de la cooperativa');
    await actualizar();
    await foto('03_captura_traslado');
    click('Guardar documento');
    await actualizar();
    expect(filas[2].clasificacion).toBe('TRASLADO_INTERNO');
    click('Avance y reportes');
    await actualizar();
    expect(root.textContent).toContain('Importes documentales');
    expect(root.textContent).toContain('sin repetir referencias');
    expect(root.textContent).toContain('Modificada tras el contraste');
    await foto('04_avance_reporte');
    const libro = f.componentInstance.libro(resultado());
    expect(libro.SheetNames).toContain('Bancos');
    expect(XLSX.utils.sheet_to_json(libro.Sheets['Otros ingresos'])).toEqual([
      jasmine.objectContaining({ 'Importe documental': 125.5, 'Importe del snapshot referencial': 122,
        'Vigencia de la referencia': 'Modificada tras el contraste', 'Diferencia por explicar': 3.5 }),
    ]);
    expect(XLSX.utils.sheet_to_json(libro.Sheets['Bancos'])).toEqual([
      jasmine.objectContaining({ Naturaleza: 'Traslado entre cuentas propias', 'Importe documental': 300 }),
    ]);
  }, 25_000);

  it('reintenta una captura incierta con la misma clave sin alterar el documento', async () => {
    const llamar = jasmine.createSpy('guardar').and.callFake(async (p: Captura) => {
      if (llamar.calls.count() === 1) throw new Error('network timeout');
      const doc = crear(p);
      filas.push(doc);
      return doc;
    });
    const f = montar({ guardar: llamar });
    const c = f.componentInstance;
    await c.ngOnInit();
    Object.assign(c.captura, { fecha: '2026-02-04', periodo: '2026-02', importe: 10, descripcion: 'Copia sintética', fuente: 'Talonario de prueba' });
    await c.guardar();
    expect(c.incierto()).toBeTrue();
    await c.guardar();
    expect(llamar.calls.mostRecent().args[1]).toEqual(llamar.calls.first().args[1]);
    expect(c.incierto()).toBeFalse();
    expect(filas.length).toBe(1);
  });

  it('solo compara una meta para un mes completo, un tipo y todos los estados', () => {
    const c = montar().componentInstance;
    c.filtrosActivos = { desde: '2026-02-01', hasta: '2026-02-28', tipo: 'INGRESO', estado: null, busqueda: '' };
    expect(c.comparacionDisponible()).toBeTrue();
    expect(c.diferenciaDocumental()).toBeNull();
    c.filtrosActivos.estado = 'OBSERVADO';
    expect(c.comparacionDisponible()).toBeFalse();
  });
});

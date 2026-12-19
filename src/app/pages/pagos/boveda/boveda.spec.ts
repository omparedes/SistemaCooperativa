import { TestBed } from '@angular/core/testing';
import * as xlsx from 'xlsx';
import { BovedaComponent } from './boveda.component';
import { BovedaService, EstadoCaja, Movimiento, Panel, SolicitudIncierta } from './boveda.service';

const base: Panel = {
  actor: 'administrador-prueba', habilitado: true, caja_habilitada: false,
  cuentas: [{ id: 10, nombre: 'Cuenta de prueba · 1234', moneda: 'PEN' }],
  custodios: [{ id: 'custodio-prueba', nombre: 'Custodio de prueba' }],
  responsables: [{ id: 'administrador-prueba', nombre: 'Administración de prueba' }],
  saldos: [
    { moneda: 'PEN', inicial: 12000, saldo: 12000, fecha_apertura: '2026-12-19', evidencia_apertura: 'Acta sintética',
      entradas: 0, salidas: 0, transito: 0, pendientes: 0, diferencias: 0, ultimo_arqueo: null },
    { moneda: 'USD', inicial: null, saldo: null, fecha_apertura: null, evidencia_apertura: null,
      entradas: 0, salidas: 0, transito: 0, pendientes: 0, diferencias: 0, ultimo_arqueo: null },
  ],
};
const traslado: Movimiento = {
  id: 17, origen: 'BOVEDA', destino: 'BANCO', moneda: 'PEN', importe: 10000, fecha: '2026-12-19',
  registrado_at: '2026-12-19T08:30:00-05:00', recibido_at: null, banco_movimiento_id: null,
  referencia_bancaria: null, cuenta_id: 10, cuenta: 'Cuenta de prueba · 1234', estado: 'EN_TRANSITO',
  responsable: 'administrador-prueba', receptor: 'custodio-prueba', nombre_responsable: 'Administración de prueba',
  nombre_receptor: 'Custodio de prueba', motivo: 'Traslado de custodia', evidencia: 'Entrega de capacitación',
  observacion: null, compensacion_id: null, revierte_id: null,
};

async function foto(nombre: string): Promise<void> {
  const w = window as Window & { __karma__?: { config?: { args?: string[] } }; __fin004Captura?: string | null };
  if (!w.__karma__?.config?.args?.includes('fin004-capturas')) return;
  w.__fin004Captura = nombre;
  await new Promise(resolve => setTimeout(resolve, 1750));
  w.__fin004Captura = null;
}

function montar(consultar: jasmine.Spy, estadoCaja = jasmine.createSpy('estadoCaja')) {
  TestBed.configureTestingModule({ providers: [{ provide: BovedaService, useValue: { consultar, estadoCaja } }] });
  const f = TestBed.createComponent(BovedaComponent);
  const root: HTMLElement = f.nativeElement;
  const estado = async () => { f.detectChanges(); await f.whenStable(); f.detectChanges(); };
  const boton = (texto: string) => [...root.querySelectorAll('button')].find(b => b.textContent?.trim() === texto)!;
  const escribir = (nombre: string, valor: string) => {
    const campo = root.querySelector<HTMLInputElement>(`[name="${nombre}"]`)!;
    campo.value = valor;
    campo.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const seleccionar = (nombre: string, texto: string) => {
    const campo = root.querySelector<HTMLSelectElement>(`[name="${nombre}"]`)!;
    campo.selectedIndex = [...campo.options].findIndex(o => o.text.includes(texto));
    campo.dispatchEvent(new Event('change', { bubbles: true }));
  };
  return { f, root, estado, boton, escribir, seleccionar };
}

describe('FIN-004 Bóveda', () => {
  it('distingue Caja preparada de Caja autorizada y entrega sin crear un cotejo bancario', async () => {
    const panel = { ...structuredClone(base), caja_preparada: true };
    const pen: EstadoCaja = {
      fecha: '2026-12-19', moneda: 'PEN', fuente_preparada: true, traslados_autorizados: false,
      apertura_confirmada: false, apertura: null, contado: null, esperado_anterior: null,
      diferencia_apertura: null, disponible: null, cobros_efectivos: null, gastos_efectivos: null, abonos_efectivos: null,
      ajustes: null, traslados_enviados: null, traslados_recibidos: null, transito: 0, indeterminados: 1,
    };
    const consultar = jasmine.createSpy('consultar').and.callFake(async () => panel);
    const caja = jasmine.createSpy('estadoCaja').and.callFake(async (moneda: string) => moneda === 'PEN'
      ? { ...pen } : { ...pen, moneda: 'USD' });
    const { f, root, estado, boton, seleccionar, escribir } = montar(consultar, caja);
    await estado();
    expect(root.textContent).toContain('Disponible transaccional de Caja');
    expect(root.textContent).toContain('Indeterminado');
    boton('Registrar entrega PEN').click();
    await estado();
    expect(root.querySelector('option[value="CAJA:BOVEDA"]')).toBeNull();
    boton('Cerrar formulario').click();
    await estado();
    await foto('04_caja_sin_apertura');

    panel.caja_habilitada = true;
    Object.assign(pen, { apertura_confirmada: true, apertura: 15000, disponible: 15000, indeterminados: 0,
      traslados_autorizados: true });
    await f.componentInstance.actualizar();
    await estado();
    boton('Registrar entrega PEN').click();
    await estado();
    seleccionar('origen', 'Caja → Bóveda');
    seleccionar('receptor', 'Custodio de prueba');
    escribir('importe', '10000');
    escribir('motivo', 'Entrega física local');
    escribir('evidencia', 'Guía sintética FIN-004.1');
    await estado();
    expect(root.querySelector('[name="cuenta"]')).toBeNull();
    await foto('05_entrega_desde_caja');
    boton('Guardar registro').click();
    await estado();
    expect(consultar).toHaveBeenCalledWith('entregar', jasmine.objectContaining({
      origen: 'CAJA', destino: 'BOVEDA', importe: 10000, cuenta_id: null, banco_movimiento_id: null,
    }), jasmine.any(String));
  }, 25_000);

  it('registra una entrega, coteja recepción bancaria y exporta el traslado separado', async () => {
    const panel = structuredClone(base);
    let movimiento: Movimiento | null = null;
    const consultar = jasmine.createSpy('consultar').and.callFake(async (accion: string) => {
      switch (accion) {
        case 'panel': return panel;
        case 'entregar':
          movimiento = { ...traslado };
          panel.saldos[0] = { ...panel.saldos[0], saldo: 2000, salidas: 10000, transito: 10000, pendientes: 1 };
          return movimiento;
        case 'movimientos': return movimiento ? [movimiento] : [];
        case 'historial': return [{ evento: 'ENTREGA', actor: traslado.responsable,
          registrado_at: traslado.registrado_at, evidencia: traslado.evidencia }];
        case 'buscar_banco': return [{ id: 30, tipo: 'Ingreso', monto: 10000, fecha_operacion: '2026-12-19',
          nro_operacion: 'DEP-PRUEBA-17', cotejado: false }];
        case 'recibir':
          movimiento = { ...traslado, estado: 'RECIBIDO', recibido_at: '2026-12-19T09:15:00-05:00',
            banco_movimiento_id: 30, referencia_bancaria: 'DEP-PRUEBA-17' };
          panel.saldos[0] = { ...panel.saldos[0], transito: 0, pendientes: 0 };
          return movimiento;
        default: throw new Error('Consulta inesperada');
      }
    });
    const { f, root, estado, boton, escribir, seleccionar } = montar(consultar);
    await estado();
    expect(root.textContent).toContain('Saldo no confirmado');
    expect(root.textContent).toContain('Caja → Bóveda y Bóveda → Caja están bloqueados');
    await foto('01_custodia');
    boton('Registrar entrega PEN').click();
    await estado();
    seleccionar('cuenta', 'Cuenta de prueba');
    seleccionar('receptor', 'Custodio de prueba');
    escribir('importe', '10000');
    escribir('motivo', 'Traslado de custodia');
    escribir('evidencia', 'Entrega de capacitación');
    await estado();
    boton('Guardar registro').click();
    await estado();
    expect(consultar).toHaveBeenCalledWith('entregar', jasmine.objectContaining({
      origen: 'BOVEDA', destino: 'BANCO', moneda: 'PEN', importe: 10000, cuenta_id: 10, banco_movimiento_id: null,
    }), jasmine.any(String));
    expect(root.textContent).toContain('Operación registrada.');
    panel.actor = traslado.receptor;
    boton('Movimientos').click();
    await estado();
    boton('BV-000017').click();
    await estado();
    boton('Confirmar recepción').click();
    await estado();
    escribir('evidencia', 'Constancia de depósito');
    escribir('referenciaBanco', 'DEP-PRUEBA-17');
    await estado();
    boton('Buscar en el libro bancario').click();
    await estado();
    root.querySelector<HTMLInputElement>('[name="bancoElegido"]')!.click();
    await estado();
    root.querySelector('#form-boveda')?.scrollIntoView({ block: 'start' });
    await foto('02_cotejo_bancario');
    boton('Guardar recepción').click();
    await estado();
    expect(consultar).toHaveBeenCalledWith('recibir', jasmine.objectContaining({ id: 17, banco_movimiento_id: 30 }), jasmine.any(String));
    expect(root.textContent).toContain('Recibido');
    root.querySelector('h1')?.scrollIntoView({ block: 'start' });
    await foto('03_reporte_movimientos');

    const url = spyOn(URL, 'createObjectURL').and.returnValue('blob:http://localhost/sintetico');
    await f.componentInstance.exportar();
    expect(url).toHaveBeenCalled();
    const blob = url.calls.mostRecent().args[0] as Blob;
    const libro = xlsx.read(await blob.arrayBuffer());
    expect(libro.SheetNames).toEqual(['Traslados PEN']);
    expect(xlsx.utils.sheet_to_json(libro.Sheets['Traslados PEN'])).toEqual([
      jasmine.objectContaining({ 'Identificador interno': 'BV-000017', Importe: 10000,
        'Operación bancaria': 'DEP-PRUEBA-17', Estado: 'Recibido' }),
    ]);
  }, 25_000);

  it('reintenta un arqueo con la misma carga y clave después de perder la respuesta', async () => {
    let fallar = true;
    const consultar = jasmine.createSpy('consultar').and.callFake(async (accion: string) => {
      if (accion==='panel') return base;
      if (fallar) {
        fallar = false;
        throw new SolicitudIncierta('Respuesta no confirmada.');
      }
      return { id: 50, diferencia: -20 };
    });
    const { estado, boton, escribir, root } = montar(consultar);
    await estado();
    boton('Registrar arqueo PEN').click();
    await estado();
    escribir('importe', '11980');
    escribir('observacion', 'Se observó efectivo faltante.');
    escribir('denominaciones', '100:119, 20:4');
    await estado();
    boton('Guardar registro').click();
    await estado();
    expect(root.textContent).toContain('Respuesta no confirmada');
    const anterior = consultar.calls.mostRecent().args;
    boton('Reintentar misma solicitud').click();
    await estado();
    expect(consultar.calls.allArgs().filter(args => args[0] === 'arqueo')).toEqual([anterior, anterior]);
    expect(root.textContent).toContain('Operación registrada.');
  });
});

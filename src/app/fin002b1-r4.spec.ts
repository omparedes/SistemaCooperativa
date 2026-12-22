import { Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from './core/services/auth.service';
import { BeneficiosService } from './core/services/beneficios.service';
import { HistorialUnificadoService } from './core/services/historial-unificado.service';
import { InquilinosService } from './core/services/inquilinos.service';
import { PagosService } from './core/services/pagos.service';
import { PdfGeneratorService } from './core/services/pdf-generator.service';
import { SociosService } from './core/services/socios.service';
import { PagoHistorial } from './pages/pagos/pago.model';
import { InquilinoDetailComponent } from './pages/socios/inquilino-detail.component';
import { SocioDetailComponent } from './pages/socios/socio-detail.component';

function pendiente<T>() {
  let resolver!: (valor: T) => void;
  let rechazar!: (error: Error) => void;
  const respuesta = new Promise<T>((resolve, reject) => { resolver = resolve; rechazar = reject; });
  return { respuesta, resolver, rechazar };
}

function pago(id: number, anulado = false): PagoHistorial {
  return {
    id, anulado, codigo_transaccion: 'RIB-R4-' + id, fecha_pago: '2026-02-01',
    monto_total: 20, metodo_pago: 'Efectivo', detalle: [], codigo_puesto: 'LAB',
    comprobante: null, motivo_anulacion: null, deleted_at: anulado ? '2026-02-02' : null,
  };
}

const turno = () => new Promise<void>(resolve => setTimeout(resolve, 0));

async function preparar<T extends SocioDetailComponent | InquilinoDetailComponent>(tipo: Type<T>, plantillaReal = false) {
  const ruta = new BehaviorSubject(convertToParamMap({ id: '36' }));
  const perfiles = jasmine.createSpyObj('perfiles', ['cargarDetalle', 'cargarDeudasVigentes', 'toggleCargoSocio']);
  perfiles.cargarDetalle.and.callFake((id: number) => Promise.resolve({
    id, dni: String(id), nombres: 'PERSONA ' + id, apellidos: 'SINTETICO', estado: 'Activo',
    habilitado: true, cobro_admin_activo: true, cobro_prev_social_activo: true,
    puesto_vigente: null, arriendo_vigente: null, titularidades: [], almacenes_vigentes: [],
    historial_arriendos: [], saldo_a_favor: 0, fecha_ingreso: '2020-01-01',
  }));
  perfiles.cargarDeudasVigentes.and.resolveTo([]);
  perfiles.toggleCargoSocio.and.resolveTo();
  const pagos = jasmine.createSpyObj('pagos', [
    'obtenerHistorialPorPagador', 'cargarDeudasPuesto', 'suscribirCambiosDePagos',
    'obtenerPagoPorId', 'anularPago',
  ]);
  pagos.obtenerHistorialPorPagador.and.resolveTo([]);
  pagos.cargarDeudasPuesto.and.resolveTo([]);
  pagos.obtenerPagoPorId.and.callFake(async (id: number) => pago(id));
  pagos.anularPago.and.resolveTo();
  const canales: { notificar: () => void; cerrar: jasmine.Spy }[] = [];
  pagos.suscribirCambiosDePagos.and.callFake((_id: number, _tipo: string, notificar: () => void) => {
    const cerrar = jasmine.createSpy('cerrar canal');
    canales.push({ notificar, cerrar });
    return cerrar;
  });
  const historial = jasmine.createSpyObj('historial', ['obtenerHistorial']);
  historial.obtenerHistorial.and.resolveTo({ registros: [], contadores: { total: 0 } });
  const config = TestBed.configureTestingModule({
    imports: [tipo],
    providers: [
      provideRouter([]),
      { provide: ActivatedRoute, useValue: { paramMap: ruta.asObservable() } },
      { provide: SociosService, useValue: perfiles },
      { provide: InquilinosService, useValue: perfiles },
      { provide: PagosService, useValue: pagos },
      { provide: HistorialUnificadoService, useValue: historial },
      { provide: BeneficiosService, useValue: {} },
      { provide: PdfGeneratorService, useValue: {} },
      { provide: AuthService, useValue: { esAdmin: () => true } },
    ],
  });
  if (!plantillaReal) {
    config.overrideComponent(tipo, { set: { template: '<p>{{ detalle()?.nombres }}</p><p>{{ error() }}</p>' } });
  }
  await config.compileComponents();
  const ficha = TestBed.createComponent(tipo);
  async function ir(id: number, destino: ComponentFixture<T> = ficha) {
    ruta.next(convertToParamMap({ id: String(id) }));
    destino.detectChanges();
    await turno();
    destino.detectChanges();
  }
  return { ficha, vista: ficha.componentInstance, ir, perfiles, pagos, canales, historial };
}

function prepararAnulacion(vista: SocioDetailComponent | InquilinoDetailComponent, id: number) {
  vista.abrirModalAnular(pago(id));
  vista.motivoSeleccionado.set('Monto incorrecto');
}

describe('FIN-002B.1-R4 · Ciclo de vida de Padrón', () => {
  it('CA-R4-01 mantiene utilizable la configuración de 36 mientras sigue pendiente la de 205', async () => {
    const { ficha, vista, ir, perfiles } = await preparar(SocioDetailComponent, true);
    const anterior = pendiente<void>();
    perfiles.toggleCargoSocio.and.returnValue(anterior.respuesta);
    await ir(205);
    const escritura = vista.onToggleCargo('admin');
    await turno();
    expect(perfiles.toggleCargoSocio).toHaveBeenCalledOnceWith(205, 'admin', false);

    await ir(36);
    vista.tab.set('configuracion');
    ficha.detectChanges();
    const rubro = Array.from((ficha.nativeElement as HTMLElement).querySelectorAll('p'))
      .find(p => p.textContent?.trim() === 'Gastos Administrativos');
    const boton = rubro?.parentElement?.parentElement?.querySelector('button');
    expect(boton?.disabled).toBeFalse();
    anterior.resolver();
    await escritura;
    ficha.detectChanges();
    expect(vista.detalle()?.cobro_admin_activo).toBeTrue();
    expect(boton?.disabled).toBeFalse();
  });

  it('CA-R4-02 carga y conserva las deudas de la nueva ficha', async () => {
    const { vista, ir, perfiles } = await preparar(SocioDetailComponent);
    const anterior = pendiente<unknown>();
    perfiles.cargarDeudasVigentes.and.callFake((id: number) =>
      id === 205 ? anterior.respuesta : Promise.resolve([{ id: 36, saldo: 22 }]),
    );
    await ir(205);
    vista.cargarDeudasTab();
    await ir(36);
    vista.cargarDeudasTab();
    await turno();
    expect(perfiles.cargarDeudasVigentes.calls.allArgs()).toEqual([[205], [36]]);
    expect(vista.deudas().map(deuda => deuda.id)).toEqual([36]);
    anterior.resolver([{ id: 205, saldo: 77 }]);
    await turno();
    expect(vista.deudas().map(deuda => deuda.id)).toEqual([36]);
    expect(vista.deudasLoading()).toBeFalse();
  });

  it('CA-R4-03 mantiene el bloqueo del mismo pago al regresar y lo libera al terminar', async () => {
    const { vista, ir, pagos } = await preparar(SocioDetailComponent);
    const anterior = pendiente<void>();
    pagos.anularPago.and.returnValue(anterior.respuesta);
    await ir(205);
    prepararAnulacion(vista, 501);
    const escritura = vista.confirmarAnulacion();
    await turno();
    await ir(36);
    expect(vista.anulando()).toBeFalse();
    await ir(205);
    prepararAnulacion(vista, 501);
    expect(vista.anulando()).toBeTrue();
    void vista.confirmarAnulacion();
    await turno();
    expect(pagos.anularPago).toHaveBeenCalledOnceWith(501, 'Monto incorrecto');
    anterior.rechazar(new Error('Rechazo de la primera visita'));
    await escritura;
    expect(vista.anulando()).toBeFalse();
    expect(vista.errorAnulacion()).toBeNull();
    expect(vista.modalAnularAbierto()).toBeTrue();
  });

  it('CA-R4-04 descarta el error anterior y conserva la actividad del nuevo modal', async () => {
    const { vista, ir, pagos } = await preparar(InquilinoDetailComponent);
    const anterior = pendiente<void>();
    const actual = pendiente<void>();
    pagos.anularPago.and.returnValues(anterior.respuesta, actual.respuesta);
    await ir(205);
    prepararAnulacion(vista, 501);
    const primera = vista.confirmarAnulacion();
    await turno();
    await ir(36);
    prepararAnulacion(vista, 502);
    const segunda = vista.confirmarAnulacion();
    await turno();
    anterior.rechazar(new Error('Error ajeno a la ficha 36'));
    await primera;
    expect(vista.pagoAAnular()?.id).toBe(502);
    expect(vista.errorAnulacion()).toBeNull();
    expect(vista.anulando()).toBeTrue();
    actual.rechazar(new Error('Rechazo del pago 502'));
    await segunda;
    expect(vista.anulando()).toBeFalse();
    expect(vista.errorAnulacion()).toBe('Rechazo del pago 502');
  });

  for (const exito of [true, false]) {
    it('CA-R4-05 conserva el estado de otra operación si la anterior ' + (exito ? 'prospera' : 'falla'), async () => {
      const { vista, ir, pagos } = await preparar(SocioDetailComponent);
      const anterior = pendiente<void>();
      const siguiente = pendiente<void>();
      pagos.anularPago.and.returnValues(anterior.respuesta, siguiente.respuesta);
      await ir(205);
      prepararAnulacion(vista, 501);
      const primera = vista.confirmarAnulacion();
      await turno();
      await ir(36);
      prepararAnulacion(vista, 502);
      const segunda = vista.confirmarAnulacion();
      await turno();
      if (exito) anterior.resolver();
      else anterior.rechazar(new Error('Rechazo anterior'));
      await primera;
      expect(pagos.anularPago.calls.allArgs()).toEqual([[501, 'Monto incorrecto'], [502, 'Monto incorrecto']]);
      expect(vista.pagoAAnular()?.id).toBe(502);
      expect(vista.anulando()).toBeTrue();
      expect(vista.errorAnulacion()).toBeNull();
      siguiente.resolver();
      await segunda;
      expect(vista.modalAnularAbierto()).toBeFalse();
    });
  }

  it('CA-R4-06 el mismo pago conserva su escritura tras destruir y recrear la ficha', async () => {
    const { ficha, vista, ir, pagos, canales, historial } = await preparar(SocioDetailComponent);
    const respuesta = pendiente<void>();
    pagos.anularPago.and.returnValue(respuesta.respuesta);
    await ir(205);
    prepararAnulacion(vista, 501);
    const escritura = vista.confirmarAnulacion();
    await turno();
    const anterior = canales.at(-1)!;
    ficha.destroy();
    expect(anterior.cerrar).toHaveBeenCalled();

    const nueva = TestBed.createComponent(SocioDetailComponent);
    await ir(205, nueva);
    prepararAnulacion(nueva.componentInstance, 501);
    const inicio = historial.obtenerHistorial.calls.count();
    anterior.notificar();
    const segundoIntento = nueva.componentInstance.confirmarAnulacion();
    await turno();
    expect(historial.obtenerHistorial.calls.count()).toBe(inicio);
    expect(pagos.anularPago).toHaveBeenCalledTimes(1);
    respuesta.resolver();
    await Promise.all([escritura, segundoIntento]);
    expect(nueva.componentInstance.modalAnularAbierto()).toBeTrue();
    expect(nueva.componentInstance.anulando()).toBeFalse();
  });

  it('CA-R4-06 en A → B → A invalida un callback Realtime y un error de la primera visita', async () => {
    const { vista, ir, canales, perfiles, historial } = await preparar(SocioDetailComponent);
    const deudaAnterior = pendiente<unknown>();
    perfiles.cargarDeudasVigentes.and.returnValue(deudaAnterior.respuesta);
    await ir(36);
    const primero = canales.at(-1)!;
    vista.cargarDeudasTab();
    await ir(205);
    await ir(36);
    const inicio = historial.obtenerHistorial.calls.count();
    primero.notificar();
    expect(primero.cerrar).toHaveBeenCalled();
    expect(historial.obtenerHistorial.calls.count()).toBe(inicio);
    deudaAnterior.rechazar(new Error('Error de la visita 1'));
    await turno();
    expect(vista.deudasError()).toBeNull();
    expect(vista.deudasLoading()).toBeFalse();
  });

  it('reconcilia una anulación incierta sin reenviar si el primer intento sigue sin confirmación', async () => {
    const { vista, ir, pagos } = await preparar(InquilinoDetailComponent);
    pagos.anularPago.and.rejectWith(new Error('Failed to fetch'));
    await ir(205);
    prepararAnulacion(vista, 501);
    await vista.confirmarAnulacion();
    expect(vista.errorAnulacion()).toContain('No se confirmó');
    await ir(36);
    await ir(205);
    prepararAnulacion(vista, 501);
    await vista.confirmarAnulacion();
    expect(pagos.anularPago).toHaveBeenCalledTimes(1);
    expect(vista.modalAnularAbierto()).toBeTrue();
    pagos.obtenerPagoPorId.and.resolveTo(pago(501, true));
    await vista.confirmarAnulacion();
    expect(pagos.anularPago).toHaveBeenCalledTimes(1);
    expect(vista.modalAnularAbierto()).toBeFalse();
  });
});

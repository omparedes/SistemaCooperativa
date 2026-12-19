import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, Router } from '@angular/router';
import { CuentaCorrienteDetailComponent } from './cuenta-corriente-detail.component';
import { CuentaCorrienteService } from './cuenta-corriente.service';
import { AuthService } from '../../core/services/auth.service';
import { CapacidadesSistemaService } from '../../core/services/capacidades-sistema.service';
import { SUPABASE_CLIENT } from '../../core/services/supabase.client';

describe('CuentaCorrienteDetailComponent — Reintentos e idempotencia de Nuevo Abono (FIN-001B.6)', () => {
  let rpcCalls: Array<{ fn: string; params: Record<string, unknown> }>;
  let shouldFailNextRpc = false;

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-12-18T08:40:59-05:00'));

    rpcCalls = [];
    shouldFailNextRpc = false;

    const dbStub = {
      auth: {
        getUser: async () => ({ data: { user: { id: '11111111-1111-4111-8111-111111111111' } } }),
      },
      rpc: async (fn: string, params: Record<string, unknown>) => {
        rpcCalls.push({ fn, params: { ...params } });
        if (fn === 'rpc_cc_detalle_persona') {
          return {
            data: {
              persona: { id: 36, puesto_id: 10, nombres: 'Prueba', apellidos: 'Sintetica', dni: '00000036', saldo_a_favor: 0 },
              deudas: [
                { id: 501, concepto: 'Luz', periodo_anio: 2026, periodo_mes: 12, monto: 50, ya_pagado: 0, saldo_pendiente: 50, estado: 'Pendiente' },
              ],
              pagos: [],
            },
            error: null,
          };
        }
        if (fn === 'rpc_procesar_pago') {
          if (shouldFailNextRpc) {
            return { data: null, error: { message: 'Network timeout simulated' } };
          }
          return { data: { codigo_transaccion: 'RIB-20261218-000001', idempotente: rpcCalls.filter(c => c.fn === 'rpc_procesar_pago').length > 1 }, error: null };
        }
        return { data: [], error: null };
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            order: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    };

    const authStub = {
      esAdmin: () => false,
      esCajaOAdmin: () => true,
    };

    const capStub = {
      cargar: async () => ({ ajustes_saldo: false, gestion_recibos: false }),
      ajustesSaldo: () => false,
      gestionRecibos: () => false,
      esErrorFuncionAusente: (err: unknown) =>
        String((err as { code?: string })?.code ?? '') === 'PGRST202' ||
        (err instanceof Error && err.message.includes('Could not find the function')),
    };

    TestBed.configureTestingModule({
      imports: [CuentaCorrienteDetailComponent],
      providers: [
        CuentaCorrienteService,
        { provide: SUPABASE_CLIENT, useValue: dbStub },
        { provide: AuthService, useValue: authStub },
        { provide: CapacidadesSistemaService, useValue: capStub },
        { provide: Router, useValue: { navigate: async () => true } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: convertToParamMap({ tipo: 'inquilino', id: '36' }) } },
        },
      ],
    });
  });

  afterEach(() => {
    jasmine.clock().uninstall();
  });

  it('congela p_fecha_pago y p_idempotency_key en el primer intento y los reutiliza aunque cambie el minuto al reintentar', async () => {
    const fixture = TestBed.createComponent(CuentaCorrienteDetailComponent);
    const comp = fixture.componentInstance;
    await comp.ngOnInit();

    comp.abrirNuevoAbono();
    comp.setAbonoDeuda({ target: { value: '501' } } as unknown as Event);
    comp.setAbonoMonto({ target: { value: '10' } } as unknown as Event);

    const keyInicial = comp.abonoIdempotencyKey();
    expect(keyInicial).toBeTruthy();

    // Intento 1 a las 08:40:59-05:00 falla por red
    shouldFailNextRpc = true;
    await comp.guardarAbono();

    expect(comp.errorModal()).toContain('No se confirmó la respuesta. Reintente la misma solicitud con su clave original');
    expect(comp.abonoIntentoIncierto()).toBeTrue();
    expect(comp.abonoIdempotencyKey()).toBe(keyInicial);
    expect(comp.abonoFechaPagoISO()).toBe('2026-12-18T13:40:59.000Z');

    // Avanza reloj 2 segundos (08:41:01-05:00, distinto minuto)
    jasmine.clock().mockDate(new Date('2026-12-18T08:41:01-05:00'));
    shouldFailNextRpc = false;
    await comp.guardarAbono();

    const pagosCalls = rpcCalls.filter(c => c.fn === 'rpc_procesar_pago');
    expect(pagosCalls.length).toBe(2);
    expect(pagosCalls[0].params['p_idempotency_key']).toBe(keyInicial);
    expect(pagosCalls[1].params['p_idempotency_key']).toBe(keyInicial);
    expect(pagosCalls[0].params['p_fecha_pago']).toBe('2026-12-18T13:40:59.000Z');
    expect(pagosCalls[1].params['p_fecha_pago']).toBe('2026-12-18T13:40:59.000Z');
    expect(comp.modalAbono()).toBeFalse();
    expect(comp.abonoIntentoIncierto()).toBeFalse();
  });

  it('no renueva la clave ni la fecha congelada al hacer clic en el método de pago ya seleccionado, pero sí al editar monto o fecha', async () => {
    const fixture = TestBed.createComponent(CuentaCorrienteDetailComponent);
    const comp = fixture.componentInstance;
    await comp.ngOnInit();

    comp.abrirNuevoAbono();
    const key1 = comp.abonoIdempotencyKey();

    // Clic en el mismo método ('Efectivo') NO debe renovar
    comp.setAbonoMetodo('Efectivo');
    expect(comp.abonoIdempotencyKey()).toBe(key1);

    // Clic en distinto método ('Transferencia') SÍ debe renovar
    comp.setAbonoMetodo('Transferencia');
    const key2 = comp.abonoIdempotencyKey();
    expect(key2).not.toBe(key1);

    // Editar monto SÍ debe renovar
    comp.setAbonoMonto({ target: { value: '25' } } as unknown as Event);
    const key3 = comp.abonoIdempotencyKey();
    expect(key3).not.toBe(key2);

    // Editar fecha SÍ debe renovar
    comp.setAbonoFecha({ target: { value: '2026-12-17' } } as unknown as Event);
    const key4 = comp.abonoIdempotencyKey();
    expect(key4).not.toBe(key3);
  });

  it('evita doble envío concurrente y genera una nueva clave para un segundo abono intencional', async () => {
    const fixture = TestBed.createComponent(CuentaCorrienteDetailComponent);
    const comp = fixture.componentInstance;
    await comp.ngOnInit();

    comp.abrirNuevoAbono();
    comp.setAbonoDeuda({ target: { value: '501' } } as unknown as Event);
    comp.setAbonoMonto({ target: { value: '10' } } as unknown as Event);
    const keyAbono1 = comp.abonoIdempotencyKey();

    const p1 = comp.guardarAbono();
    const p2 = comp.guardarAbono(); // mientras guardando() === true
    await Promise.all([p1, p2]);

    expect(rpcCalls.filter(c => c.fn === 'rpc_procesar_pago').length).toBe(1);

    // Segundo abono intencional
    comp.abrirNuevoAbono();
    comp.setAbonoDeuda({ target: { value: '501' } } as unknown as Event);
    comp.setAbonoMonto({ target: { value: '10' } } as unknown as Event);
    const keyAbono2 = comp.abonoIdempotencyKey();
    expect(keyAbono2).not.toBe(keyAbono1);

    await comp.guardarAbono();
    const pagosCalls = rpcCalls.filter(c => c.fn === 'rpc_procesar_pago');
    expect(pagosCalls.length).toBe(2);
    expect(pagosCalls[0].params['p_idempotency_key']).toBe(keyAbono1);
    expect(pagosCalls[1].params['p_idempotency_key']).toBe(keyAbono2);
  });

  it('diferencia rechazo confirmado del servidor de una respuesta incierta de red y usa el puesto histórico de la deuda', async () => {
    const fixture = TestBed.createComponent(CuentaCorrienteDetailComponent);
    const comp = fixture.componentInstance;
    await comp.ngOnInit();

    // Simular inquilino histórico sin puesto vigente pero deuda con puesto_id = 78
    comp.detalle.set({
      persona: { id: 2010, tipo: 'inquilino', nombre: 'Historico', dni: '97002010', saldo_a_favor: 0, puesto_id: undefined, deuda_pendiente: 100 },
      deudas: [
        { id: 1001, puesto_id: 78, codigo_puesto: 'L-78', concepto: 'Luz', periodo_anio: 2026, periodo_mes: 5, monto: 100, ya_pagado: 0, saldo_pendiente: 100, estado: 'Pendiente', fecha_generacion: '2026-12-10' },
      ],
      pagos: [],
    });

    comp.abrirNuevoAbono();
    comp.setAbonoDeuda({ target: { value: '1001' } } as unknown as Event);
    comp.setAbonoMonto({ target: { value: '100' } } as unknown as Event);

    // Simular rechazo confirmado de negocio (no es error de red)
    const svc = TestBed.inject(CuentaCorrienteService);
    spyOn(svc, 'crearAbono').and.returnValues(
      Promise.reject(new Error('Cuenta con saldo en revisión')),
      Promise.resolve({ codigo_transaccion: 'RIB-20261218-000010' }),
    );

    await comp.guardarAbono();
    expect(comp.abonoIntentoIncierto()).toBeFalse();
    expect(comp.errorModal()).toContain('Operación rechazada');
    expect(comp.errorModal()).toContain('No se registró ningún pago');

    // Segundo intento exitoso: debe enviar el puesto_id histórico (78) de la deuda
    await comp.guardarAbono();
    const args = (svc.crearAbono as jasmine.Spy).calls.mostRecent().args;
    expect(args[2]).toBe(78);
  });

  it('degrada limpiamente en pestaña abierta si rpc_listar_ajustes_saldo desaparece tras rollback (PGRST202)', async () => {
    const capSvc = TestBed.inject(CapacidadesSistemaService);
    const cargarSpy = spyOn(capSvc, 'cargar').and.returnValues(
      Promise.resolve({ caja_estabilizada: true, ajustes_saldo: true, gestion_recibos: true }),
      Promise.resolve({ caja_estabilizada: true, ajustes_saldo: false, gestion_recibos: false }),
    );
    const svc = TestBed.inject(CuentaCorrienteService);
    spyOn(svc, 'listarAjustesSaldo').and.rejectWith(
      new Error('Could not find the function public.rpc_listar_ajustes_saldo'),
    );

    const fixture = TestBed.createComponent(CuentaCorrienteDetailComponent);
    const comp = fixture.componentInstance;
    comp.tab.set('ajustes');
    await comp.ngOnInit();

    expect(cargarSpy).toHaveBeenCalledWith(true);
    expect(comp.error()).toBeNull();
    expect(comp.detalle()?.persona?.id).toBe(36);
    expect(comp.ajustesSaldo()).toEqual([]);
    expect(comp.tab()).toBe('deudas');
  });

  it('calcula saldo objetivo desde importe de ajuste (+/-) y exige confirmación previa en Ajustar Saldo', async () => {
    const fixture = TestBed.createComponent(CuentaCorrienteDetailComponent);
    const comp = fixture.componentInstance;
    await comp.ngOnInit();

    comp.detalle.set({
      persona: {
        id: 36, tipo: 'inquilino', nombre: 'Negativo', dni: '00000036',
        saldo_a_favor: -644.90, deuda_pendiente: 0, updated_at: '2026-12-18T10:00:00Z',
      },
      deudas: [],
      pagos: [],
    });

    comp.abrirAjustarSaldo();
    comp.setAjusteModo('diferencia');
    comp.setAjusteImporte({ target: { value: '644.90' } } as unknown as Event);
    expect(comp.ajusteForm().saldo_objetivo).toBe(0);
    expect(comp.ajusteDiferenciaPreview()).toBe(644.90);

    comp.setAjusteMotivo({ target: { value: 'Regularización autorizada por acta contable' } } as unknown as Event);
    comp.solicitarConfirmacionAjuste();
    expect(comp.ajusteConfirmando()).toBeTrue();

    // Reversión vinculada hacia saldo negativo (-644.90) debe ser permitida en UI
    comp.detalle.set({
      persona: {
        id: 36, tipo: 'inquilino', nombre: 'Regularizado', dni: '00000036',
        saldo_a_favor: 0, deuda_pendiente: 0, updated_at: '2026-12-18T10:05:00Z',
      },
      deudas: [],
      pagos: [],
    });
    comp.abrirRevertirAjuste({
      id: 1,
      tipo_pagador: 'inquilino',
      saldo_anterior: -644.90,
      diferencia: 644.90,
      saldo_resultante: 0,
      motivo: 'Regularización previa',
      referencia: 'ACTA-012-2026',
      pago_vinculado_id: null,
      ajuste_revertido_id: null,
      created_at: '2026-12-18T10:00:00Z',
      actor: 'Admin',
    });
    comp.solicitarConfirmacionAjuste();
    expect(comp.errorModal()).toBeNull();
    expect(comp.ajusteForm().saldo_objetivo).toBe(-644.90);
    expect(comp.ajusteConfirmando()).toBeTrue();
  });
});

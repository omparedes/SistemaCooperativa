import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { PagosService } from '../../core/services/pagos.service';
import { PdfGeneratorService } from '../../core/services/pdf-generator.service';
import { CapacidadesSistemaService } from '../../core/services/capacidades-sistema.service';
import { PagoWizardComponent } from './pago-wizard.component';
import { BusquedaResultado, DeudaItem } from './pago.model';

describe('PagoWizardComponent — Prevención saldo negativo y cobro exacto controlado', () => {
  let flagCobroExacto = false;
  let saldoMock = -520.00;
  let lastProcesarArgs: Record<string, unknown> | null = null;
  let procesarCalls = 0;

  const mockPagosService = {
    buscarPagador: async () => [],
    cargarDeudasPuesto: async (): Promise<DeudaItem[]> => [
      {
        monto_id: 901,
        concepto: 'Cuota Extraordinaria Sintética',
        codigo_puesto: 'A-12',
        periodo_anio: 2026,
        periodo_mes: 12,
        monto_original: 15.0,
        ya_pagado: 0,
        saldo_pendiente: 15.0,
        fecha_generacion: '2026-12-01',
      },
    ],
    obtenerSaldoAFavor: async () => saldoMock,
    obtenerFlagCobroExactoSaldoNegativo: async () => flagCobroExacto,
    procesarPago: async (params: Record<string, unknown>) => {
      procesarCalls += 1;
      lastProcesarArgs = params;
      return {
        pago_id: 5001,
        codigo_transaccion: 'RIB-2026-000999',
        fecha_pago: '2026-12-17T20:00:00.000Z',
        created_at: '2026-12-17T20:00:00.000Z',
        requiere_revision: saldoMock < 0,
        idempotente: false,
      };
    },
  };

  const mockPdfService = {
    generarYAbrir: async () => undefined,
  };

  beforeEach(async () => {
    flagCobroExacto = false;
    saldoMock = -520.00;
    lastProcesarArgs = null;
    procesarCalls = 0;

    await TestBed.configureTestingModule({
      imports: [PagoWizardComponent],
      providers: [
        provideRouter([]),
        { provide: PagosService, useValue: mockPagosService },
        { provide: PdfGeneratorService, useValue: mockPdfService },
        { provide: CapacidadesSistemaService, useValue: { cargar: async () => ({}), ajustesSaldoHabilitado: () => false } },
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { queryParamMap: convertToParamMap({}) } },
        },
      ],
    }).compileComponents();
  });

  for (const tipo of ['socio', 'inquilino'] as const) {
    it(`[${tipo}] Cuenta en revisión (-520.00 + deuda 15.00): bloquea cuando PERMITIR_COBRO_EXACTO_SALDO_NEGATIVO está OFF y nunca resta saldo negativo`, async () => {
      flagCobroExacto = false;
      saldoMock = -520.00;

      const fixture = TestBed.createComponent(PagoWizardComponent);
      const comp = fixture.componentInstance;
      const pagador: BusquedaResultado = {
        tipo,
        persona_id: tipo === 'socio' ? 101 : 202,
        dni: '00000001',
        nombre_completo: 'PAGADOR REVISION SINTETICO',
        puesto_id: 12,
        codigo_puesto: 'A-12',
      };

      await comp.seleccionar(pagador);

      expect(comp.tieneSaldoEnRevision()).toBe(true);
      expect(comp.creditoDisponible()).toBe(0);
      expect(comp.bloqueadoPorSaldoEnRevision()).toBe(true);

      comp.pagarTodo();
      expect(comp.paso()).toBe(1);

      comp.montoRecibido.set(15);
      expect(comp.distribucionFifo()[0].monto_aplicado).toBe(15);
      expect(comp.puedeContinuarPaso2()).toBe(false);
    });

    it(`[${tipo}] Cuenta en revisión (-520.00 + deuda 15.00): con flag ON permite cobro exacto S/ 15.00 o parcial exacto S/ 5.00, pero rechaza exceso S/ 16.00`, async () => {
      flagCobroExacto = true;
      saldoMock = -520.00;

      const fixture = TestBed.createComponent(PagoWizardComponent);
      const comp = fixture.componentInstance;
      const pagador: BusquedaResultado = {
        tipo,
        persona_id: tipo === 'socio' ? 101 : 202,
        dni: '00000001',
        nombre_completo: 'PAGADOR REVISION SINTETICO',
        puesto_id: 12,
        codigo_puesto: 'A-12',
      };

      await comp.seleccionar(pagador);
      expect(comp.bloqueadoPorSaldoEnRevision()).toBe(false);

      // Pagar Todo carga exactamente S/ 15.00 (nunca 535.00)
      comp.pagarTodo();
      expect(comp.paso()).toBe(2);
      expect(comp.montoRecibido()).toBe(15);
      expect(comp.totalAplicado()).toBe(15);
      expect(comp.saldoUtilizado()).toBe(0);
      expect(comp.saldoRestante()).toBe(0);
      expect(comp.puedeContinuarPaso2()).toBe(true);

      // Exceso de S/ 1.00 (S/ 16.00 para deuda 15.00) debe bloquearse
      comp.montoRecibido.set(16);
      expect(comp.totalAplicado()).toBe(15);
      expect(comp.puedeContinuarPaso2()).toBe(false);

      // Parcial exacto de S/ 5.00 permitido sin excedente ni uso de saldo
      comp.montoRecibido.set(5);
      expect(comp.totalAplicado()).toBe(5);
      expect(comp.saldoUtilizado()).toBe(0);
      expect(comp.puedeContinuarPaso2()).toBe(true);

      // Vuelve a S/ 15.00 y confirma con idempotency_key + expected_saldo + fecha persistida
      comp.montoRecibido.set(15);
      comp.irPaso3();
      expect(comp.paso()).toBe(3);

      await comp.confirmarPago();
      expect(procesarCalls).toBe(1);
      expect(lastProcesarArgs?.['monto_recibido']).toBe(15);
      expect(lastProcesarArgs?.['saldo_utilizado']).toBe(0);
      expect(lastProcesarArgs?.['expected_saldo']).toBe(-520.00);
      expect(typeof lastProcesarArgs?.['idempotency_key']).toBe('string');
      expect(comp.codigoTransaccion()).toBe('RIB-2026-000999');
      expect(comp.fechaPagoPersistida()?.toISOString()).toBe('2026-12-17T20:00:00.000Z');
    });
  }

  it('mantiene intacto el cobro en cuentas sanas con saldo a favor positivo (S/ 25.00)', async () => {
    flagCobroExacto = false;
    saldoMock = 25.0;

    const fixture = TestBed.createComponent(PagoWizardComponent);
    const comp = fixture.componentInstance;
    await comp.seleccionar({
      tipo: 'socio',
      persona_id: 303,
      dni: '12345678',
      nombre_completo: 'SOCIO SANO SINTETICO',
      puesto_id: 12,
      codigo_puesto: 'A-12',
    });

    expect(comp.tieneSaldoEnRevision()).toBe(false);
    expect(comp.creditoDisponible()).toBe(25);
    comp.montoRecibido.set(0);
    expect(comp.totalAplicado()).toBe(15);
    expect(comp.saldoUtilizado()).toBe(15);
    expect(comp.saldoRestante()).toBe(10);
    expect(comp.puedeContinuarPaso2()).toBe(true);
  });
});

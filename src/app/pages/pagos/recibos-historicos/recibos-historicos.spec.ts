import { TestBed } from '@angular/core/testing';
import { CapacidadesSistemaService } from '../../../core/services/capacidades-sistema.service';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';
import {
  calcularResumenLineas,
  sugerirSiguienteNumeroFisico,
} from './recibos-historicos.model';

describe('FIN-002A Recibos Históricos (capacidades y helpers)', () => {
  it('calcula subtotales por método y marca transferencia sin referencia sin inventarla', () => {
    const res = calcularResumenLineas([
      {
        concepto_id: 1,
        concepto_descripcion: 'Luz',
        periodo_anio: 2025,
        periodo_mes: 12,
        monto: 89.9,
        metodo_pago: 'Efectivo',
        referencia_bancaria: null,
        observacion: null,
      },
      {
        concepto_id: 2,
        concepto_descripcion: 'Agua',
        periodo_anio: 2026,
        periodo_mes: 1,
        monto: 5.0,
        metodo_pago: 'Transferencia',
        referencia_bancaria: '',
        observacion: null,
      },
    ]);

    expect(res.efectivo).toBe(89.9);
    expect(res.transferencia).toBe(5.0);
    expect(res.total).toBe(94.9);
    expect(res.transferenciaSinReferencia).toBeTrue();
  });

  it('sugiere el siguiente número físico preservando ceros a la izquierda y prefijos', () => {
    expect(sugerirSiguienteNumeroFisico('000145')).toBe('000146');
    expect(sugerirSiguienteNumeroFisico('A-0099')).toBe('A-0100');
    expect(sugerirSiguienteNumeroFisico('SIN-NUM')).toBe('');
  });

  it('mantiene recibos_historicos en false tras rollback de 00105 sin romper RC1/RC2', async () => {
    const rpcSpy = jasmine.createSpy('rpc').and.resolveTo({
      data: {
        caja_estabilizada: true,
        ajustes_saldo: true,
        gestion_recibos: true,
      },
      error: null,
    });
    TestBed.configureTestingModule({
      providers: [
        CapacidadesSistemaService,
        { provide: SUPABASE_CLIENT, useValue: { rpc: rpcSpy } },
      ],
    });

    const svc = TestBed.inject(CapacidadesSistemaService);
    const caps = await svc.cargar(true);
    expect(caps.caja_estabilizada).toBeTrue();
    expect(caps.ajustes_saldo).toBeTrue();
    expect(caps.gestion_recibos).toBeTrue();
    expect(caps.recibos_historicos).toBeFalse();
    expect(svc.recibosHistoricosHabilitado()).toBeFalse();
  });
});

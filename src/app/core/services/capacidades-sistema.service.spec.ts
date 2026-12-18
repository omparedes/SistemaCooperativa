import { TestBed } from '@angular/core/testing';
import { SUPABASE_CLIENT } from './supabase.client';
import { CapacidadesSistemaService } from './capacidades-sistema.service';

describe('CapacidadesSistemaService — Independencia de Caja respecto de 00103/00104 (R3)', () => {
  it('reporta capacidades reales cuando backend tiene solo 00101–00102', async () => {
    const rpcCalls: string[] = [];
    const mockDb = {
      rpc: async (fn: string) => {
        rpcCalls.push(fn);
        return {
          data: { caja_estabilizada: true, ajustes_saldo: false, gestion_recibos: false },
          error: null,
        };
      },
    };

    TestBed.configureTestingModule({
      providers: [{ provide: SUPABASE_CLIENT, useValue: mockDb }],
    });

    const svc = TestBed.inject(CapacidadesSistemaService);
    const caps = await svc.cargar();

    expect(rpcCalls).toEqual(['rpc_capacidades_sistema']);
    expect(caps.caja_estabilizada).toBe(true);
    expect(caps.ajustes_saldo).toBe(false);
    expect(caps.gestion_recibos).toBe(false);
    expect(svc.ajustesSaldoHabilitado()).toBe(false);
    expect(svc.gestionRecibosHabilitado()).toBe(false);
    expect(svc.errorCapacidades()).toBeNull();
  });

  it('degrada limpiamente cuando rpc_capacidades_sistema no existe aún (PGRST202)', async () => {
    const mockDb = {
      rpc: async () => ({
        data: null,
        error: { code: 'PGRST202', message: 'Could not find the function public.rpc_capacidades_sistema' },
      }),
    };

    TestBed.configureTestingModule({
      providers: [{ provide: SUPABASE_CLIENT, useValue: mockDb }],
    });

    const svc = TestBed.inject(CapacidadesSistemaService);
    const caps = await svc.cargar();
    expect(caps.caja_estabilizada).toBe(false);
    expect(caps.ajustes_saldo).toBe(false);
    expect(caps.gestion_recibos).toBe(false);
    expect(svc.errorCapacidades()).toBeNull();
  });

  it('NO oculta errores reales de permisos o red al consultar capacidades', async () => {
    const mockDb = {
      rpc: async () => ({
        data: null,
        error: { code: '42501', message: 'permission denied for function rpc_capacidades_sistema' },
      }),
    };

    TestBed.configureTestingModule({
      providers: [{ provide: SUPABASE_CLIENT, useValue: mockDb }],
    });

    const svc = TestBed.inject(CapacidadesSistemaService);
    await expectAsync(svc.cargar()).toBeRejectedWithError(/permission denied/);
    expect(svc.errorCapacidades()).toContain('permission denied');
  });
});

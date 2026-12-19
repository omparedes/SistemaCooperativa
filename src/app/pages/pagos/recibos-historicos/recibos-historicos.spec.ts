import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import * as XLSX from 'xlsx';
import { AuthService } from '../../../core/services/auth.service';
import { CapacidadesSistemaService } from '../../../core/services/capacidades-sistema.service';
import { SUPABASE_CLIENT } from '../../../core/services/supabase.client';
import {
  calcularResumenLineas,
  sugerirSiguienteNumeroFisico,
} from './recibos-historicos.model';
import { RecibosHistoricosComponent } from './recibos-historicos.component';
import { RecibosHistoricosService } from './recibos-historicos.service';

describe('FIN-002A.1 Recibos Históricos (capacidades, catálogos, edición y helpers)', () => {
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

  it('cargarCatalogos propaga error real en vez de devolver listas vacías silenciosas (R1)', async () => {
    const chain = {
      select: () => chain,
      is: () => chain,
      order: () => Promise.resolve({ data: null, error: { message: 'permission denied for socios' } }),
    };
    TestBed.configureTestingModule({
      providers: [
        RecibosHistoricosService,
        { provide: SUPABASE_CLIENT, useValue: { from: () => chain } },
      ],
    });

    const svc = TestBed.inject(RecibosHistoricosService);
    await expectAsync(svc.cargarCatalogos()).toBeRejectedWithError(/Error cargando/);
  });

  it('listarRecibos retorna items y total_count para paginación real (R5)', async () => {
    const rpcSpy = jasmine.createSpy('rpc').and.resolveTo({
      data: { items: [{ id: 10, numero_fisico: '000010' }], total_count: 250 },
      error: null,
    });
    TestBed.configureTestingModule({
      providers: [
        RecibosHistoricosService,
        { provide: SUPABASE_CLIENT, useValue: { rpc: rpcSpy } },
      ],
    });

    const svc = TestBed.inject(RecibosHistoricosService);
    const res = await svc.listarRecibos({ limit: 50, offset: 50 });
    expect(res.total_count).toBe(250);
    expect(res.items.length).toBe(1);
    expect(rpcSpy).toHaveBeenCalledWith('rpc_rh_listar_recibos', jasmine.objectContaining({ p_limit: 50, p_offset: 50 }));
  });

  it('verificarSiYaGuardado no confunde recibo 123 con 1234 y recupera por idempotencyKey exacta', async () => {
    const listarSpy = jasmine.createSpy('listarRecibos').and.resolveTo({
      items: [{ id: 99, numero_fisico: '1234', serie_fisica: '001', estado: 'REGISTRADO_PENDIENTE' }],
      total_count: 1,
    });
    const registrarSpy = jasmine.createSpy('registrarRecibo').and.resolveTo({
      ok: true,
      idempotente: true,
      recibo_id: 77,
      serie_fisica: '001',
      numero_fisico: '123',
      total_general: 50,
      estado: 'REGISTRADO_PENDIENTE',
      atribucion_estado: 'VERIFICADA',
    });

    TestBed.configureTestingModule({
      providers: [
        {
          provide: RecibosHistoricosService,
          useValue: {
            cargarCapacidadRegularizacion: async () => false,
            cargarCatalogos: async () => ({ conceptos: [], personas: [], puestos: [] }),
            listarTalonarios: async () => [],
            listarRecibos: listarSpy,
            registrarRecibo: registrarSpy,
          },
        },
        {
          provide: AuthService,
          useValue: { esAdmin: signal(false), esCaja: signal(true), perfil: signal({ id: 'u1', rol: 'Caja' }) },
        },
      ],
    });

    const fixture = TestBed.createComponent(RecibosHistoricosComponent);
    const comp = fixture.componentInstance;
    comp.talonarioId.set(1);
    comp.numeroFisico.set('123');
    comp.solicitudIncierta.set(true);
    const claveOriginal = comp.idempotencyKey();

    await comp.verificarSiYaGuardado();

    expect(listarSpy).not.toHaveBeenCalled();
    expect(registrarSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      numero_fisico: '123',
      idempotency_key: claveOriginal,
    }));
    expect(comp.mensajeOk()).toContain('ID #77');
    expect(comp.mensajeOk()).toContain('reintento idempotente');
    expect(comp.solicitudIncierta()).toBeFalse();
  });

  it('bloquea preventivamente folio numérico fuera de rango sin invocar registrarRecibo', async () => {
    const registrarSpy = jasmine.createSpy('registrarRecibo');
    TestBed.configureTestingModule({
      providers: [
        {
          provide: RecibosHistoricosService,
          useValue: {
            cargarCapacidadRegularizacion: async () => false,
            cargarCatalogos: async () => ({ conceptos: [], personas: [], puestos: [] }),
            listarTalonarios: async () => [],
            registrarRecibo: registrarSpy,
          },
        },
        {
          provide: AuthService,
          useValue: { esAdmin: signal(true), esCaja: signal(false), perfil: signal({ id: 'u1', rol: 'Administrador' }) },
        },
      ],
    });

    const fixture = TestBed.createComponent(RecibosHistoricosComponent);
    const comp = fixture.componentInstance;
    comp.talonarios.set([{
      id: 10,
      codigo_talonario: 'SOC-034101-034200',
      serie: 'SOC',
      ambito_numeracion: '2026-034101-034200',
      tipo_pagador_objetivo: 'socio',
      fecha_inicio_habilitada: '2026-01-01',
      fecha_corte_real: null,
      rango_desde: 34101,
      rango_hasta: 34200,
      operador_asignado_id: 'op-uuid-123',
      operador_asignado_nombre: 'Digitador 1',
      activo: true,
      observacion: null,
      total_registrados: 0,
      capacidad_esperada: 100,
      total_anulados: 0,
      total_pendientes_revision: 0,
      ultimo_numero_fisico: null,
    }]);
    comp.talonarioId.set(10);
    comp.numeroFisico.set('034201');

    await comp.guardarRecibo(false);

    expect(registrarSpy).not.toHaveBeenCalled();
    expect(comp.errorGlobal()).toContain('fuera del rango');
  });

  it('editarTalonario carga campos y crearTalonario envía id al guardar', async () => {
    const guardarTalSpy = jasmine.createSpy('guardarTalonario').and.resolveTo({ ok: true, talonario_id: 10 });
    const listarTalSpy = jasmine.createSpy('listarTalonarios').and.resolveTo([]);
    TestBed.configureTestingModule({
      providers: [
        {
          provide: RecibosHistoricosService,
          useValue: {
            cargarCapacidadRegularizacion: async () => false,
            cargarCatalogos: async () => ({ conceptos: [], personas: [], puestos: [] }),
            listarTalonarios: listarTalSpy,
            guardarTalonario: guardarTalSpy,
          },
        },
        {
          provide: AuthService,
          useValue: { esAdmin: signal(true), esCaja: signal(false), perfil: signal({ id: 'u1', rol: 'Administrador' }) },
        },
      ],
    });

    const fixture = TestBed.createComponent(RecibosHistoricosComponent);
    const comp = fixture.componentInstance;
    comp.editarTalonario({
      id: 10,
      codigo_talonario: 'SOC-034101-034200',
      serie: 'SOC',
      ambito_numeracion: '2026-034101-034200',
      tipo_pagador_objetivo: 'socio',
      fecha_inicio_habilitada: '2026-01-01',
      fecha_corte_real: '2026-10-31',
      rango_desde: 34101,
      rango_hasta: 34200,
      operador_asignado_id: 'op-uuid-123',
      operador_asignado_nombre: 'Digitador 1',
      activo: true,
      observacion: 'Talonario 1',
      total_registrados: 1,
      ultimo_numero_fisico: '034101',
    });

    expect(comp.editandoTalonarioId()).toBe(10);
    await comp.crearTalonario();

    expect(guardarTalSpy).toHaveBeenCalledWith(jasmine.objectContaining({
      id: 10,
      codigo_talonario: 'SOC-034101-034200',
      fecha_corte_real: '2026-10-31',
      operador_asignado_id: 'op-uuid-123',
    }));
    expect(comp.editandoTalonarioId()).toBeNull();
  });
});

describe('FIN-003B.1 Regularizaciones de tarjetas', () => {
  it('exporta importes documentales en su propia hoja y conserva los montos reconocidos', () => {
    TestBed.configureTestingModule({
      providers: [
        { provide: RecibosHistoricosService, useValue: {} },
        { provide: AuthService, useValue: {} },
      ],
    });
    const comp = TestBed.createComponent(RecibosHistoricosComponent).componentInstance;
    const libro = comp.crearLibroReporte({
      alcance: 'TALONARIO_FISICO', desde: '2026-01-01', hasta: '2026-01-31',
      digital_erp: null, historico_reconocido_faltante: { total: 0, efectivo: 0, transferencia: 0, cantidad: 0 },
      historico_provisional_pendiente: { total: 0, cantidad: 0 },
      historico_conciliado_sin_duplicar: { total: 0, cantidad: 0 },
      consolidado_verificado: null, monto_cierre_referencia: null, diferencia_vs_cierre: null,
      por_fecha: [], por_concepto: [], regularizaciones_tarjetas: [{
        periodo: '2026-01', fecha_recibo: '2026-01-31', talonario: 'SOC-TEST', numero_fisico: '0007',
        estado: 'REGISTRADO_PENDIENTE', descripcion: 'Regularización sintética', importe_documental: 125, metodo_pago: null,
      }],
    });
    expect(XLSX.utils.sheet_to_json(libro.Sheets['Regularizaciones_Tarjetas'])).toEqual([
      jasmine.objectContaining({ numero_fisico: '0007', importe_documental: 125, metodo_pago: 'Sin determinar' }),
    ]);
    expect(XLSX.utils.sheet_to_json(libro.Sheets['Resumen_Alcance'])).toEqual([
      jasmine.objectContaining({ historico_reconocido_faltante: 0, provisional_pendiente: 0 }),
    ]);
  });

  it('envía el documento sin seleccionar un pagador y conserva la clave ante respuesta incierta', async () => {
    const guardar = jasmine.createSpy('guardarRegularizacion').and.returnValues(
      Promise.reject(new Error('network timeout')),
      Promise.resolve({ recibo_id: 101, serie_fisica: 'SOC', numero_fisico: '0007',
        estado: 'REGISTRADO_PENDIENTE', atribucion_estado: 'TERCERO', idempotente: true }),
    );
    const ordinario = jasmine.createSpy('registrarRecibo');
    TestBed.configureTestingModule({
      providers: [
        { provide: RecibosHistoricosService, useValue: { guardarRegularizacion: guardar, registrarRecibo: ordinario } },
        { provide: AuthService, useValue: { esAdmin: signal(false), esCaja: signal(true) } },
      ],
    });
    const comp = TestBed.createComponent(RecibosHistoricosComponent).componentInstance;
    comp.regularizacionHabilitada.set(true);
    comp.cambiarNaturaleza(true);
    comp.talonarioId.set(1);
    comp.numeroFisico.set('0007');
    comp.datosRegularizacion.set({
      periodo: '2026-01', descripcion: 'Regularización sintética', importe_documental: 125,
      metodo_pago: null, evidencia: null,
    });
    const clave = comp.idempotencyKey();
    await comp.guardarRecibo(true);
    expect(comp.solicitudIncierta()).toBeTrue();
    await comp.verificarSiYaGuardado();
    for (const args of guardar.calls.allArgs()) {
      expect(args[0]).toEqual(jasmine.objectContaining({
        numero_fisico: '0007', periodo: '2026-01', importe_documental: 125, metodo_pago: null,
      }));
      expect(args[0].socio_id).toBeUndefined();
      expect(args[1]).toEqual({ clave });
    }
    expect(guardar).toHaveBeenCalledTimes(2);
    expect(ordinario).not.toHaveBeenCalled();
    expect(comp.numeroFisico()).toBe('0008');
  });
});

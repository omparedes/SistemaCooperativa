import { TestBed } from '@angular/core/testing';
import {
  HistorialUnificadoService,
  claseBadgeEstadoHistorial,
  etiquetaAtribucionHistorial,
  etiquetaEstadoHistorial,
} from './historial-unificado.service';
import { SUPABASE_CLIENT } from './supabase.client';

describe('HistorialUnificadoService', () => {
  let service: HistorialUnificadoService;
  let rpcSpy: jasmine.Spy;

  beforeEach(() => {
    rpcSpy = jasmine.createSpy('rpc');
    TestBed.configureTestingModule({
      providers: [
        HistorialUnificadoService,
        {
          provide: SUPABASE_CLIENT,
          useValue: { rpc: rpcSpy },
        },
      ],
    });
    service = TestBed.inject(HistorialUnificadoService);
  });

  it('consulta rpc_historial_unificado_persona y normaliza el caso Inquilino 36 (28/4/1=33)', async () => {
    rpcSpy.and.resolveTo({
      data: {
        persona: { tipo: 'inquilino', id: 36, nombre: 'LA ROSA LOPEZ MARGARITA LILIANA', dni: '00000036' },
        contadores: {
          erp_vigentes: 28,
          erp_anulados: 4,
          erp_total: 32,
          historicos_total: 1,
          historicos_reconocidos: 1,
          historicos_conciliados: 0,
          historicos_pendientes: 0,
          historicos_anulados: 0,
          total: 33,
        },
        registros: [
          {
            uid: 'HISTORICO:2',
            origen: 'HISTORICO',
            origen_id: 2,
            fecha_efectiva: '2026-01-03',
            fecha_registro: '2026-12-21T10:00:00Z',
            documento_codigo: 'INQ-003165',
            talonario_codigo: 'INQ-ENERO-2026',
            importe: '94.90',
            monto_saldo_favor_aplicado: '0',
            metodo_pago: 'Transferencia',
            referencia_bancaria: null,
            estado: 'RECONOCIDO_FALTANTE',
            anulado: false,
            motivo_anulacion: null,
            atribucion_estado: 'SIN_PUESTO',
            puesto_id: null,
            codigo_puesto: null,
            pago_erp_vinculado_id: null,
            pago_erp_vinculado_codigo: null,
            observacion: null,
            fuente_documento: 'Talonario físico',
            version_actual: '1',
            pagador_nombre: 'LA ROSA LOPEZ MARGARITA LILIANA',
            pagador_dni: '00000036',
            conceptos: [
              { concepto: 'Luz', periodo_anio: 2025, periodo_mes: 11, monto: '89.90', metodo_pago: 'Transferencia', referencia_bancaria: null },
              { concepto: 'Agua', periodo_anio: 2025, periodo_mes: 11, monto: '5.00', metodo_pago: 'Transferencia', referencia_bancaria: null },
            ],
          },
        ],
        filtro_origen: 'todos',
        limit: 200,
        offset: 0,
      },
      error: null,
    });

    const resp = await service.obtenerHistorial('inquilino', 36, 'todos');

    expect(rpcSpy).toHaveBeenCalledWith('rpc_historial_unificado_persona', {
      p_tipo: 'inquilino',
      p_id: 36,
      p_origen: 'todos',
      p_limit: 200,
      p_offset: 0,
    });
    expect(resp.contadores.erp_vigentes).toBe(28);
    expect(resp.contadores.erp_anulados).toBe(4);
    expect(resp.contadores.historicos_total).toBe(1);
    expect(resp.contadores.total).toBe(33);
    expect(resp.registros[0].importe).toBe(94.9);
    expect(resp.registros[0].atribucion_estado).toBe('SIN_PUESTO');
    expect(resp.registros[0].puesto_id).toBeNull();
    expect(resp.registros[0].conceptos[0].monto).toBe(89.9);
    expect(resp.registros[0].conceptos[1].monto).toBe(5);
  });

  it('propaga error cuando el backend deniega el acceso', async () => {
    rpcSpy.and.resolveTo({
      data: null,
      error: { message: 'No autorizado: sesión revocada o vencida.' },
    });

    await expectAsync(service.obtenerHistorial('socio', 1)).toBeRejectedWithError(
      'No autorizado: sesión revocada o vencida.',
    );
  });

  it('expone etiquetas y clases consistentes por origen y atribución', () => {
    expect(etiquetaEstadoHistorial('VIGENTE', 'ERP')).toBe('Vigente');
    expect(etiquetaEstadoHistorial('ANULADO', 'ERP')).toBe('Anulado');
    expect(etiquetaEstadoHistorial('RECONOCIDO_FALTANTE', 'HISTORICO')).toBe('Ingreso faltante reconocido');
    expect(etiquetaEstadoHistorial('CONCILIADO_EXISTENTE', 'HISTORICO')).toBe('Conciliado con ERP');
    expect(etiquetaAtribucionHistorial('SIN_PUESTO')).toBe('Sin puesto asignado');
    expect(claseBadgeEstadoHistorial('ANULADO', 'ERP')).toContain('red');
    expect(claseBadgeEstadoHistorial('RECONOCIDO_FALTANTE', 'HISTORICO')).toContain('amber');
  });
});

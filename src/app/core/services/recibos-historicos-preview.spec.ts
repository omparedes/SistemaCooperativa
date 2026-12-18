import {
  clasificarReciboHistorico,
  EntradaReciboHistorico,
  RecibosHistoricosPreviewService,
} from './recibos-historicos-preview.service';

function entradaBase(overrides: Partial<EntradaReciboHistorico> = {}): EntradaReciboHistorico {
  return {
    serie: '001',
    numeroFisico: '000145',
    tipoPersona: 'socio',
    fechaFisica: '2026-04-10',
    fechaPago: '2026-04-10',
    periodoAnio: 2026,
    periodoMes: 4,
    responsableHistorico: 'SOCIO-SINT-01',
    codigoPuesto: 'B-04',
    concepto: 'Agua',
    importe: 30,
    metodoPago: 'Efectivo',
    estadoFisico: 'Vigente',
    referenciaRibPrevia: '',
    ...overrides,
  };
}

describe('RecibosHistoricosPreviewService (H1.1 solo lectura y clasificación)', () => {
  it('preserva ceros a la izquierda en numeroFisico y diferencia series distintas con el mismo número', () => {
    const svc = new RecibosHistoricosPreviewService();
    const regA = svc.simularCaptura(entradaBase({ serie: '001', numeroFisico: '000007' }), {
      ocupanteVigenteEnFecha: 'VALIDO',
      deudaExistentePendiente: 30,
    });
    const regB = svc.simularCaptura(entradaBase({ serie: '002', numeroFisico: '000007' }), {
      ocupanteVigenteEnFecha: 'VALIDO',
      deudaExistentePendiente: 0,
    });

    expect(regA.entrada.numeroFisico).toBe('000007');
    expect(regA.resultado.numeroNormalizado).toBe('000007');
    expect(regA.resultado.clasificacion).toBe('APLICAR_DEUDA_EXISTENTE');
    expect(regB.resultado.clasificacion).toBe('CREAR_CARGO_Y_PAGO_VALIDADO');
  });

  it('clasifica los 4 escenarios y mantiene la referencia RIB previa cuando vincula pago existente', () => {
    const r1 = clasificarReciboHistorico(
      entradaBase({ referenciaRibPrevia: 'RIB-2026-000111' }),
      { ocupanteVigenteEnFecha: 'VALIDO', coincidenciaExactaPago: true, pagoExistenteRib: 'RIB-2026-000111' },
    );
    expect(r1.clasificacion).toBe('VINCULAR_PAGO_EXISTENTE');
    expect(r1.referenciaRibConservada).toBe('RIB-2026-000111');

    const r2 = clasificarReciboHistorico(entradaBase(), {
      ocupanteVigenteEnFecha: 'VALIDO',
      deudaExistentePendiente: 50,
    });
    expect(r2.clasificacion).toBe('APLICAR_DEUDA_EXISTENTE');

    const r3 = clasificarReciboHistorico(entradaBase(), {
      ocupanteVigenteEnFecha: 'VALIDO',
      deudaExistentePendiente: 0,
    });
    expect(r3.clasificacion).toBe('CREAR_CARGO_Y_PAGO_VALIDADO');

    const r4 = clasificarReciboHistorico(entradaBase(), {
      ocupanteVigenteEnFecha: 'OTRO_OCUPANTE',
    });
    expect(r4.clasificacion).toBe('REVISION_MANUAL');
  });

  it('prohíbe reutilizar número físico anulado y detecta duplicados dentro de la misma serie', () => {
    const svc = new RecibosHistoricosPreviewService();
    const anulado = svc.simularCaptura(
      entradaBase({ serie: '001', numeroFisico: '000050', estadoFisico: 'Anulado', importe: 0 }),
      { ocupanteVigenteEnFecha: 'VALIDO' },
    );
    expect(anulado.resultado.clasificacion).toBe('REVISION_MANUAL');

    const intentoReuso = svc.simularCaptura(
      entradaBase({ serie: '001', numeroFisico: '000050', estadoFisico: 'Vigente', importe: 30 }),
      { ocupanteVigenteEnFecha: 'VALIDO', deudaExistentePendiente: 30 },
    );
    expect(intentoReuso.resultado.clasificacion).toBe('REVISION_MANUAL');
    expect(intentoReuso.resultado.motivos.some(m => m.includes('Anulado'))).toBe(true);
  });

  it('no vincula automáticamente solo por coincidencia de monto y fecha', () => {
    const r = clasificarReciboHistorico(entradaBase(), {
      ocupanteVigenteEnFecha: 'VALIDO',
      coincidenciaSoloMontoYFecha: true,
      pagoExistenteRib: 'RIB-2026-000888',
    });
    expect(r.clasificacion).toBe('REVISION_MANUAL');
    expect(r.motivos.some(m => m.includes('monto y fecha'))).toBe(true);
  });

  it('respeta el corte real configurable por talonario y permite desactivar la captura manteniendo la consulta', () => {
    const svc = new RecibosHistoricosPreviewService();
    svc.configurarCorteTalonario('001', '2026-10-31');

    svc.simularCaptura(entradaBase({ fechaFisica: '2026-05-01' }), {
      ocupanteVigenteEnFecha: 'VALIDO',
      deudaExistentePendiente: 30,
    });

    const fueraDeCorte = svc.simularCaptura(
      entradaBase({ numeroFisico: '000999', fechaFisica: '2026-11-15' }),
      { ocupanteVigenteEnFecha: 'VALIDO', deudaExistentePendiente: 30 },
    );
    expect(fueraDeCorte.resultado.clasificacion).toBe('REVISION_MANUAL');

    svc.setCargaHabilitada(false);
    expect(() =>
      svc.simularCaptura(entradaBase({ numeroFisico: '001000' }), { ocupanteVigenteEnFecha: 'VALIDO' }),
    ).toThrow();
    expect(svc.buscarEnVistaPrevia('000145', '').length).toBe(1);
    expect(svc.buscarEnVistaPrevia('000999', '').length).toBe(1);
  });
});

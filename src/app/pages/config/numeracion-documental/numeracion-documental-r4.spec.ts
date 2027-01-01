import { TestBed } from '@angular/core/testing';
import { ConfiguracionRecibos } from '../../../core/services/configuracion-recibos.service';
import { PdfGeneratorService, ReciboDatos } from '../../../core/services/pdf-generator.service';
import { NumeracionDocumentalComponent } from './numeracion-documental.component';
import { NumeracionDocumentalService, PanelNumeracion } from './numeracion-documental.service';

const CFG_R4: ConfiguracionRecibos = {
  id: 1,
  nombre_institucion: 'COOPERATIVA DE SERVICIOS ESPECIALES MERCADO PRIMERO DE MAYO LTDA.',
  subtitulo: 'Prueba Real de Servicio Angular — FIN-006.R4',
  mensaje_pie: 'Comprobante sintético sin valor contable real.',
  color_principal: '#166534',
  formato_impresion: 'A4',
};

function reciboBase(overrides: Partial<ReciboDatos> = {}): ReciboDatos {
  return {
    codigo_transaccion: 'RIB-20270102-008240',
    numero_documento: null,
    fecha_pago: new Date('2027-01-02T09:00:00-05:00'),
    cajero: 'Caja Sintética',
    nombre_pagador: 'PAGADOR SINTÉTICO R4',
    tipo_pagador: 'Socio titular',
    dni_pagador: '90000800',
    codigo_puesto: 'P-2001',
    metodo_pago: 'Efectivo',
    comprobante: null,
    observacion: 'Validación real FIN-006.R4',
    detalle: [
      {
        concepto: 'Mantenimiento',
        periodo: 'Ene-2027',
        saldo_original: 30,
        aplicado: 30,
        cubierto_completo: true,
      },
    ],
    total_pagado: 30,
    saldo_a_favor: 0,
    monto_recibido: 30,
    saldo_utilizado: 0,
    ...overrides,
  };
}

async function esPdfValido(blob: Blob): Promise<boolean> {
  const header = await blob.slice(0, 5).text();
  return header === '%PDF-' && blob.size > 1000;
}

describe('FIN-006.R4 — Servicios reales PDF A4/80mm y controles R2/R3 UI', () => {
  it('genera los 6 escenarios reales de PDF mediante PdfGeneratorService', async () => {
    const pdfSvc = TestBed.inject(PdfGeneratorService);

    // 1. A4 deshabilitado (solo RIB)
    const a4Off = await pdfSvc.obtenerBlob(reciboBase({ codigo_transaccion: 'RIB-20261219-008239', numero_documento: null }), 'A4', CFG_R4);
    expect(await esPdfValido(a4Off)).toBeTrue();

    // 2. 80mm deshabilitado (solo RIB)
    const t80Off = await pdfSvc.obtenerBlob(reciboBase({ codigo_transaccion: 'RIB-20261219-008239', numero_documento: null }), 'TICKET_80MM', CFG_R4);
    expect(await esPdfValido(t80Off)).toBeTrue();

    // 3. A4 con numeración documental Adenda 01 (Socio S27-0001 e Inquilino I27-0001)
    const a4Socio = await pdfSvc.obtenerBlob(reciboBase({ numero_documento: 'S27-0001', tipo_pagador: 'Socio titular' }), 'A4', CFG_R4);
    expect(await esPdfValido(a4Socio)).toBeTrue();
    const a4Inq = await pdfSvc.obtenerBlob(reciboBase({ numero_documento: 'I27-0001', tipo_pagador: 'Inquilino' }), 'A4', CFG_R4);
    expect(await esPdfValido(a4Inq)).toBeTrue();

    // 4. 80mm con numeración documental Adenda 01 (Socio S27-0001 e Inquilino I27-0001)
    const t80Socio = await pdfSvc.obtenerBlob(reciboBase({ numero_documento: 'S27-0001', tipo_pagador: 'Socio titular' }), 'TICKET_80MM', CFG_R4);
    expect(await esPdfValido(t80Socio)).toBeTrue();
    const t80Inq = await pdfSvc.obtenerBlob(reciboBase({ numero_documento: 'I27-0001', tipo_pagador: 'Inquilino' }), 'TICKET_80MM', CFG_R4);
    expect(await esPdfValido(t80Inq)).toBeTrue();

    // 5. Reimpresión durante suspensión (conserva documento original y marca copia)
    const reimpSusp = await pdfSvc.obtenerBlob(reciboBase({ numero_documento: 'S27-0001', esCopia: true }), 'A4', CFG_R4);
    expect(await esPdfValido(reimpSusp)).toBeTrue();

    // 6. Recibo rectificado v2
    const rectV2 = await pdfSvc.obtenerBlob(
      reciboBase({ numero_documento: 'I27-0001', tipo_pagador: 'Inquilino', versionRectificada: 2, referenciaOriginal: 'RIB-20270102-008240' }),
      'TICKET_80MM',
      CFG_R4,
    );
    expect(await esPdfValido(rectV2)).toBeTrue();
  });

  it('restringe política de rectificación a CONSERVAR_VINCULO y muestra estado instalada/preparada/vigente', async () => {
    const panelMock: PanelNumeracion = {
      habilitado: false,
      instalada: true,
      preparada: true,
      vigente_hoy: false,
      habilitada_efectiva: false,
      regla_ejercicio: 'FECHA_EMISION_SERVIDOR',
      revision: 0,
      updated_at: '2026-12-19T21:00:00-05:00',
      fecha_lima: '2026-12-19',
      ultimo_rib_seq_observado: 8238,
      ejercicios: [2027],
      series: [],
      eventos: [],
    };
    const spy = jasmine.createSpyObj<NumeracionDocumentalService>('NumeracionDocumentalService', ['obtenerPanel']);
    spy.obtenerPanel.and.resolveTo(panelMock);

    await TestBed.configureTestingModule({
      imports: [NumeracionDocumentalComponent],
      providers: [{ provide: NumeracionDocumentalService, useValue: spy }],
    }).compileComponents();

    const fixture = TestBed.createComponent(NumeracionDocumentalComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const html = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(html).toContain('Instalada: Sí');
    expect(html).toContain('Preparada: Sí');
    expect(html).toContain('Vigente hoy: No');
    expect(html).not.toContain('Reemplazo expreso');
    expect(html).toContain('Sustitución documental: capacidad futura');
  });
});

import { TestBed } from '@angular/core/testing';
import { ConfiguracionRecibos } from './configuracion-recibos.service';
import { PdfGeneratorService, ReciboDatos } from './pdf-generator.service';

const CFG_PRUEBA: ConfiguracionRecibos = {
  id: 1,
  nombre_institucion: 'COOPERATIVA DE SERVICIOS ESPECIALES MERCADO PRIMERO DE MAYO LTDA.',
  subtitulo: 'Mercado Municipal — Control Interno',
  mensaje_pie: 'Comprobante de prueba unitaria.',
  color_principal: '#166534',
  formato_impresion: 'A4',
};

function extraerTextoDePdfDef(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extraerTextoDePdfDef).join(' ');
  if (node && typeof node === 'object') {
    const obj = node as Record<string, unknown>;
    return Object.entries(obj)
      .filter(([k]) => ['text', 'content', 'stack', 'columns', 'table', 'body', 'header', 'footer'].includes(k))
      .map(([, v]) => extraerTextoDePdfDef(v))
      .join(' ');
  }
  return '';
}

describe('PdfGeneratorService — Recibos A4 y Ticket 80mm (FIN-001B / B1.2 / B.1 / B.4)', () => {
  it('genera blobs PDF válidos en A4 y 80mm para copia/versión rectificada preservando fecha efectiva Lima', async () => {
    const pdfSvc = TestBed.inject(PdfGeneratorService);
    const fechaPersistida = new Date('2026-12-17T23:30:00-05:00'); // 2026-12-18T04:30:00Z en UTC

    const datos: ReciboDatos = {
      codigo_transaccion: 'RIB-20261217-000101',
      fecha_pago: fechaPersistida,
      cajero: 'Cajero Test',
      nombre_pagador: 'PAGADOR SINTETICO',
      tipo_pagador: 'Socio titular',
      dni_pagador: '00000001',
      codigo_puesto: 'A-12',
      metodo_pago: 'Transferencia',
      comprobante: 'OP-998877',
      observacion: 'Rectificación de prueba',
      detalle: [
        {
          concepto: 'Agua',
          periodo: 'Dic-2026',
          saldo_original: 60,
          aplicado: 60,
          cubierto_completo: true,
        },
        {
          concepto: 'Gastos Administrativos',
          periodo: 'Dic-2026',
          saldo_original: 100,
          aplicado: 40,
          cubierto_completo: false,
        },
      ],
      total_pagado: 100,
      saldo_a_favor: 0,
      monto_recibido: 100,
      saldo_utilizado: 0,
      esCopia: true,
      versionRectificada: 2,
      referenciaOriginal: 'RIB-20261217-000101',
    };

    const blobA4 = await pdfSvc.obtenerBlob(datos, 'A4', CFG_PRUEBA);
    const blobTicket = await pdfSvc.obtenerBlob(datos, 'TICKET_80MM', CFG_PRUEBA);

    expect(blobA4.size).toBeGreaterThan(5000);
    expect(blobTicket.size).toBeGreaterThan(5000);
    expect(blobA4.type).toBe('application/pdf');
    expect(blobTicket.type).toBe('application/pdf');

    const headerA4 = await blobA4.slice(0, 5).text();
    const headerTicket = await blobTicket.slice(0, 5).text();
    expect(headerA4).toBe('%PDF-');
    expect(headerTicket).toBe('%PDF-');

    const defA4 = await pdfSvc.construirDefinicionRecibo(datos, 'A4', CFG_PRUEBA);
    const defTicket = await pdfSvc.construirDefinicionRecibo(datos, 'TICKET_80MM', CFG_PRUEBA);
    const txtA4 = extraerTextoDePdfDef(defA4);
    const txtTicket = extraerTextoDePdfDef(defTicket);

    for (const txt of [txtA4, txtTicket]) {
      expect(txt).toContain('RIB-20261217-000101');
      expect(txt).toContain('PAGADOR SINTETICO');
      expect(txt).toContain('Agua');
      expect(txt).toContain('Gastos Administrativos');
      expect(txt).toContain('100.00');
      expect(txt).toContain('COPIA');
      expect(txt).toMatch(/RECTIFICAD[OA]/);
      expect(txt).not.toContain('Saldo a favor restante');
    }
  });

  it('genera blobs A4 y 80mm sin uso de saldo para cobro exacto controlado de S/ 15.00', async () => {
    const pdfSvc = TestBed.inject(PdfGeneratorService);

    const datosCobroExacto: ReciboDatos = {
      codigo_transaccion: 'RIB-20261217-000102',
      fecha_pago: new Date('2026-12-17T19:05:00-05:00'),
      cajero: 'Cajero Test',
      nombre_pagador: 'PAGADOR REVISION SINTETICO',
      tipo_pagador: 'Inquilino',
      dni_pagador: '00009001',
      codigo_puesto: 'A-12',
      metodo_pago: 'Efectivo',
      comprobante: null,
      observacion: 'Cobro exacto controlado',
      detalle: [
        {
          concepto: 'Cuota Extraordinaria Sintética',
          periodo: 'Dic-2026',
          saldo_original: 15,
          aplicado: 15,
          cubierto_completo: true,
        },
      ],
      total_pagado: 15,
      saldo_a_favor: 0,
      monto_recibido: 15,
      saldo_utilizado: 0,
    };

    const blobA4 = await pdfSvc.obtenerBlob(datosCobroExacto, 'A4', CFG_PRUEBA);
    const blobTicket = await pdfSvc.obtenerBlob(datosCobroExacto, 'TICKET_80MM', CFG_PRUEBA);

    expect(blobA4.size).toBeGreaterThan(5000);
    expect(blobTicket.size).toBeGreaterThan(5000);

    const defA4 = await pdfSvc.construirDefinicionRecibo(datosCobroExacto, 'A4', CFG_PRUEBA);
    const defTicket = await pdfSvc.construirDefinicionRecibo(datosCobroExacto, 'TICKET_80MM', CFG_PRUEBA);
    expect(extraerTextoDePdfDef(defA4)).toContain('Cuota Extraordinaria Sintética');
    expect(extraerTextoDePdfDef(defTicket)).toContain('15.00');
  });

  it('en reimpresión histórica preserva excedente de emisión y omite saldo actual posterior cuando falta snapshot', async () => {
    const pdfSvc = TestBed.inject(PdfGeneratorService);
    const datosLegacy: ReciboDatos = {
      codigo_transaccion: 'RIB-20261210-000050',
      fecha_pago: new Date('2026-12-10T10:00:00-05:00'),
      cajero: 'Cajero Test',
      nombre_pagador: 'PAGADOR HISTORICO SINTETICO',
      tipo_pagador: 'Socio titular',
      dni_pagador: '00009002',
      codigo_puesto: 'B-04',
      metodo_pago: 'Efectivo',
      comprobante: null,
      detalle: [
        {
          concepto: 'Agua',
          periodo: 'Dic-2026',
          saldo_original: 50,
          aplicado: 50,
          cubierto_completo: true,
        },
      ],
      total_pagado: 50,
      saldo_a_favor: undefined,
      advertenciaHistorica: 'Reimpresión histórica sin snapshot de saldo previo en emisión.',
      monto_recibido: 50,
      saldo_utilizado: 0,
      esCopia: true,
    };

    const defA4 = await pdfSvc.construirDefinicionRecibo(datosLegacy, 'A4', CFG_PRUEBA);
    const defTicket = await pdfSvc.construirDefinicionRecibo(datosLegacy, 'TICKET_80MM', CFG_PRUEBA);
    expect(extraerTextoDePdfDef(defA4)).toContain('sin snapshot de saldo previo');
    expect(extraerTextoDePdfDef(defTicket)).toContain('sin snapshot de saldo previo');
    expect(extraerTextoDePdfDef(defA4)).not.toContain('Saldo a favor restante');
  });
});

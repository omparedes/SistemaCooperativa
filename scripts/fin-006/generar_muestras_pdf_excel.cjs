const fs = require('fs');
const path = require('path');
const XLSX = require('xlsx');
const pdfmake = require('pdfmake/build/pdfmake');
const pdfFonts = require('pdfmake/build/vfs_fonts');

pdfmake.addVirtualFileSystem(pdfFonts);
pdfmake.addFonts({
  Roboto: {
    normal: 'Roboto-Regular.ttf',
    bold: 'Roboto-Medium.ttf',
    italics: 'Roboto-Italic.ttf',
    bolditalics: 'Roboto-MediumItalic.ttf',
  },
});

const outDir = path.resolve(__dirname, '../../scratch/fin-006-entrega/staging/08_PDF_EXCEL');
fs.mkdirSync(outDir, { recursive: true });

async function writePdf(docDef, filename) {
  const buf = await pdfmake.createPdf(docDef).getBuffer();
  fs.writeFileSync(path.join(outDir, filename), buf);
  console.log('Generated', filename, buf.length, 'bytes');
}

function buildA4({ numeroDocumento, codigoRib, fecha, pagador, puesto, total }) {
  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 40],
    content: [
      { text: 'COOPERATIVA PRIMERO DE MAYO', fontSize: 14, bold: true, alignment: 'center', color: '#166534' },
      { text: 'Muestra Sintética — FIN-006 Numeración Documental', fontSize: 9, alignment: 'center', color: '#6B7280', margin: [0, 2, 0, 12] },
      { text: numeroDocumento || codigoRib, fontSize: 15, bold: true, alignment: 'center', color: '#166534' },
      ...(numeroDocumento ? [{ text: `Ref. interna: ${codigoRib}`, fontSize: 8.5, alignment: 'center', color: '#6B7280', margin: [0, 2, 0, 0] }] : []),
      { text: fecha, fontSize: 9, alignment: 'center', color: '#374151', margin: [0, 4, 0, 16] },
      {
        table: {
          widths: ['30%', '70%'],
          body: [
            [{ text: 'Pagador:', bold: true }, pagador],
            [{ text: 'Puesto:', bold: true }, puesto],
            [{ text: 'Método:', bold: true }, 'Efectivo'],
            [{ text: 'Concepto:', bold: true }, 'Mantenimiento y Servicios (Ene-2027)'],
            [{ text: 'Total Pagado:', bold: true }, `S/ ${total.toFixed(2)}`],
          ],
        },
        layout: 'lightHorizontalLines',
      },
      { text: 'Documento sintético sin valor contable real — Generado para auditoría FIN-006.', fontSize: 8, italics: true, color: '#6B7280', alignment: 'center', margin: [0, 24, 0, 0] },
    ],
  };
}

function build80mm({ numeroDocumento, codigoRib, fecha, pagador, puesto, total }) {
  return {
    pageSize: { width: 226.77, height: 340 },
    pageMargins: [14, 14, 14, 14],
    content: [
      { text: 'COOP. PRIMERO DE MAYO', fontSize: 9, bold: true, alignment: 'center' },
      { text: 'RECIBO DE PAGO (SINTÉTICO)', fontSize: 8, bold: true, alignment: 'center', margin: [0, 2, 0, 6] },
      { text: numeroDocumento || codigoRib, fontSize: 10, bold: true, alignment: 'center' },
      ...(numeroDocumento ? [{ text: `Ref. interna: ${codigoRib}`, fontSize: 6.5, alignment: 'center', color: '#444444', margin: [0, 1, 0, 4] }] : []),
      { text: `Fecha: ${fecha}`, fontSize: 7.5, alignment: 'center', margin: [0, 2, 0, 6] },
      { text: `Pagador: ${pagador}`, fontSize: 7.5 },
      { text: `Puesto: ${puesto}`, fontSize: 7.5, margin: [0, 0, 0, 6] },
      { text: '----------------------------------------', fontSize: 7, alignment: 'center' },
      { text: `TOTAL: S/ ${total.toFixed(2)}`, fontSize: 9.5, bold: true, alignment: 'right', margin: [0, 4, 0, 4] },
      { text: '----------------------------------------', fontSize: 7, alignment: 'center' },
      { text: 'Muestra sintética FIN-006', fontSize: 6.5, alignment: 'center', margin: [0, 8, 0, 0] },
    ],
  };
}

(async () => {
  await writePdf(
    buildA4({ numeroDocumento: null, codigoRib: 'RIB-20261219-008238', fecha: '19 de diciembre de 2026 (Lima)', pagador: 'Socio Sintético #1', puesto: 'P-2001', total: 50.0 }),
    'recibo_2026_modo_actual_A4.pdf'
  );
  await writePdf(
    build80mm({ numeroDocumento: null, codigoRib: 'RIB-20261219-008238', fecha: '19/12/2026 10:00', pagador: 'Socio Sintético #1', puesto: 'P-2001', total: 50.0 }),
    'recibo_2026_modo_actual_80mm.pdf'
  );
  await writePdf(
    buildA4({ numeroDocumento: 'SOC-2027-000001', codigoRib: 'RIB-20270102-008239', fecha: '02 de enero de 2027 (Lima)', pagador: 'Socio Sintético #1', puesto: 'P-2001', total: 30.0 }),
    'recibo_2027_serie_SOC_A4.pdf'
  );
  await writePdf(
    build80mm({ numeroDocumento: 'SOC-2027-000001', codigoRib: 'RIB-20270102-008239', fecha: '02/01/2027 09:00', pagador: 'Socio Sintético #1', puesto: 'P-2001', total: 30.0 }),
    'recibo_2027_serie_SOC_80mm.pdf'
  );

  // Excel muestra sintética
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    { Ejercicio: 2026, Serie: 'N/A (RIB)', Documento_Visible: '(Deshabilitado)', Ref_Interna_RIB: 'RIB-20261219-008238', Fecha_Lima: '2026-12-19', Estado: 'EMITIDO', Importe_PEN: 50.0 },
    { Ejercicio: 2027, Serie: 'SOC', Documento_Visible: 'SOC-2027-000001', Ref_Interna_RIB: 'RIB-20270102-008239', Fecha_Lima: '2027-01-02', Estado: 'EMITIDO', Importe_PEN: 30.0 },
    { Ejercicio: 2027, Serie: 'INQ', Documento_Visible: 'INQ-2027-000001', Ref_Interna_RIB: 'RIB-20270102-008240', Fecha_Lima: '2027-01-02', Estado: 'EMITIDO', Importe_PEN: 20.0 },
    { Ejercicio: 2027, Serie: 'COM', Documento_Visible: 'COM-2027-000001', Ref_Interna_RIB: 'RIB-20270102-008241', Fecha_Lima: '2027-01-02', Estado: 'EMITIDO', Importe_PEN: 50.0 },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'MUESTRA_FIN006');
  const xlsxPath = path.join(outDir, 'reporte_numeracion_documental_muestra_sintetica.xlsx');
  XLSX.writeFile(wb, xlsxPath);
  console.log('Generated', path.basename(xlsxPath));
})();

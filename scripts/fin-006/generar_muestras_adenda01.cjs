const crypto = require('crypto');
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

const outDir = path.resolve(__dirname, '../../scratch/fin-006-adenda01/staging/08_PDF_EXCEL');
fs.mkdirSync(outDir, { recursive: true });

async function writePdf(docDef, filename) {
  const buf = await pdfmake.createPdf(docDef).getBuffer();
  fs.writeFileSync(path.join(outDir, filename), buf);
  console.log('Generated', filename, buf.length, 'bytes');
}

function buildA4({ numeroDocumento, codigoRib, fecha, pagador, tipoPagador, puesto, concepto, total }) {
  return {
    pageSize: 'A4',
    pageMargins: [40, 40, 40, 40],
    content: [
      { text: 'COOPERATIVA PRIMERO DE MAYO', fontSize: 14, bold: true, alignment: 'center', color: '#166534' },
      { text: 'Muestra Sintética — FIN-006-ACT-2027 (Adenda Vinculante 01)', fontSize: 9, alignment: 'center', color: '#6B7280', margin: [0, 2, 0, 12] },
      { text: numeroDocumento, fontSize: 15, bold: true, alignment: 'center', color: '#166534' },
      { text: `Ref. interna: ${codigoRib}`, fontSize: 8.5, alignment: 'center', color: '#6B7280', margin: [0, 2, 0, 0] },
      { text: fecha, fontSize: 9, alignment: 'center', color: '#374151', margin: [0, 4, 0, 16] },
      {
        table: {
          widths: ['30%', '70%'],
          body: [
            [{ text: 'Titular:', bold: true }, `${pagador} (${tipoPagador})`],
            [{ text: 'Puesto / Espacio:', bold: true }, puesto],
            [{ text: 'Método:', bold: true }, 'Efectivo'],
            [{ text: 'Concepto:', bold: true }, concepto],
            [{ text: 'Total Pagado:', bold: true }, `S/ ${total.toFixed(2)}`],
          ],
        },
        layout: 'lightHorizontalLines',
      },
      { text: 'Documento sintético sin valor contable real — Auditoría FIN-006 Adenda 01.', fontSize: 8, italics: true, color: '#6B7280', alignment: 'center', margin: [0, 24, 0, 0] },
    ],
  };
}

function build80mm({ numeroDocumento, codigoRib, fecha, pagador, tipoPagador, puesto, total }) {
  return {
    pageSize: { width: 226.77, height: 340 },
    pageMargins: [14, 14, 14, 14],
    content: [
      { text: 'COOP. PRIMERO DE MAYO', fontSize: 9, bold: true, alignment: 'center' },
      { text: 'RECIBO DE PAGO (SINTÉTICO)', fontSize: 8, bold: true, alignment: 'center', margin: [0, 2, 0, 6] },
      { text: numeroDocumento, fontSize: 10, bold: true, alignment: 'center' },
      { text: `Ref. interna: ${codigoRib}`, fontSize: 6.5, alignment: 'center', color: '#444444', margin: [0, 1, 0, 4] },
      { text: `Fecha: ${fecha}`, fontSize: 7.5, alignment: 'center', margin: [0, 2, 0, 6] },
      { text: `Titular (${tipoPagador}): ${pagador}`, fontSize: 7.5 },
      { text: `Puesto: ${puesto}`, fontSize: 7.5, margin: [0, 0, 0, 6] },
      { text: '----------------------------------------', fontSize: 7, alignment: 'center' },
      { text: `TOTAL: S/ ${total.toFixed(2)}`, fontSize: 9.5, bold: true, alignment: 'right', margin: [0, 4, 0, 4] },
      { text: '----------------------------------------', fontSize: 7, alignment: 'center' },
      { text: 'Muestra sintética Adenda 01', fontSize: 6.5, alignment: 'center', margin: [0, 8, 0, 0] },
    ],
  };
}

(async () => {
  await writePdf(
    buildA4({ numeroDocumento: 'S27-0001', codigoRib: 'RIB-20270102-008239', fecha: '02 de enero de 2027 (Lima)', pagador: 'Socio Sintético #1', tipoPagador: 'SOCIO', puesto: 'P-5001 + ALM-5003', concepto: 'Mantenimiento + Almacén (Ene-2027)', total: 50.0 }),
    'recibo_2027_S27-0001_A4.pdf'
  );
  await writePdf(
    build80mm({ numeroDocumento: 'S27-0001', codigoRib: 'RIB-20270102-008239', fecha: '02/01/2027 09:00', pagador: 'Socio Sintético #1', tipoPagador: 'SOCIO', puesto: 'P-5001 + ALM-5003', total: 50.0 }),
    'recibo_2027_S27-0001_80mm.pdf'
  );
  await writePdf(
    buildA4({ numeroDocumento: 'I27-0001', codigoRib: 'RIB-20270102-008240', fecha: '02 de enero de 2027 (Lima)', pagador: 'Inquilino Sintético #1', tipoPagador: 'INQUILINO', puesto: 'P-5002', concepto: 'Alquiler parcial (Ene-2027)', total: 20.0 }),
    'recibo_2027_I27-0001_A4.pdf'
  );
  await writePdf(
    build80mm({ numeroDocumento: 'I27-0001', codigoRib: 'RIB-20270102-008240', fecha: '02/01/2027 09:05', pagador: 'Inquilino Sintético #1', tipoPagador: 'INQUILINO', puesto: 'P-5002', total: 20.0 }),
    'recibo_2027_I27-0001_80mm.pdf'
  );

  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet([
    { Ejercicio: 2027, Serie: 'SOC', Documento_Visible: 'S27-0001', Ref_Interna_RIB: 'RIB-20270102-008239', Fecha_Lima: '2027-01-02', Alcance: 'SOCIO', Detalle: 'Puesto + Almacén', Estado: 'EMITIDO', Importe_PEN: 50.0 },
    { Ejercicio: 2027, Serie: 'INQ', Documento_Visible: 'I27-0001', Ref_Interna_RIB: 'RIB-20270102-008240', Fecha_Lima: '2027-01-02', Alcance: 'INQUILINO', Detalle: 'Pago parcial', Estado: 'EMITIDO', Importe_PEN: 20.0 },
    { Ejercicio: 2027, Serie: 'SOC', Documento_Visible: 'S27-10000', Ref_Interna_RIB: 'RIB-20270601-018239', Fecha_Lima: '2027-06-01', Alcance: 'SOCIO', Detalle: 'Ampliación natural >9999', Estado: 'EMITIDO', Importe_PEN: 1.0 },
    { Ejercicio: 2028, Serie: 'SOC', Documento_Visible: 'S28-0001', Ref_Interna_RIB: 'RIB-20280101-018240', Fecha_Lima: '2028-01-01', Alcance: 'SOCIO', Detalle: 'Transición anual 2028', Estado: 'EMITIDO', Importe_PEN: 5.0 },
    { Ejercicio: 2028, Serie: 'INQ', Documento_Visible: 'I28-0001', Ref_Interna_RIB: 'RIB-20280101-018241', Fecha_Lima: '2028-01-01', Alcance: 'INQUILINO', Detalle: 'Transición anual 2028', Estado: 'EMITIDO', Importe_PEN: 5.0 },
  ]);
  XLSX.utils.book_append_sheet(wb, ws, 'ADENDA01_2027');
  const xlsxPath = path.join(outDir, 'reporte_adenda01_muestra_sintetica.xlsx');
  XLSX.writeFile(wb, xlsxPath);
  console.log('Generated', path.basename(xlsxPath));

  // Manifiesto SHA-256 de evidencias generadas en staging
  const stagingDir = path.resolve(__dirname, '../../scratch/fin-006-adenda01/staging');
  const hashes = [];
  function walk(dir) {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full);
      else if (ent.name !== 'SHA256SUMS.txt') {
        const data = fs.readFileSync(full);
        const h = crypto.createHash('sha256').update(data).digest('hex');
        hashes.push(`${h}  ${path.relative(stagingDir, full).replace(/\\/g, '/')}`);
      }
    }
  }
  walk(stagingDir);
  hashes.sort();
  fs.writeFileSync(path.join(stagingDir, 'SHA256SUMS.txt'), hashes.join('\n') + '\n', 'utf-8');
  console.log('Updated SHA256SUMS.txt with', hashes.length, 'entries');
})();

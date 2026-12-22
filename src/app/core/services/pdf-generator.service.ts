import { inject, Injectable } from '@angular/core';
import { EstadoCaja, indicadoresCaja } from '../../pages/pagos/boveda/boveda.service';
import {
  formatearFechaLargaLima,
  formatearFechaTicketLima,
} from '../../shared/utils/fecha-lima.util';
import {
  ConfiguracionRecibos,
  ConfiguracionRecibosService,
  FormatoImpresion,
} from './configuracion-recibos.service';
import type { RegistroHistorialUnificado } from './historial-unificado.service';

export type { FormatoImpresion };
import type {
  ArqueoConcepto,
  ArqueoPago,
  ArqueoResumen,
  BloqueIngresos,
  CajaAjuste,
  GastoArqueoRow,
  SubgrupoMetodo,
} from './reportes.service';
// @types/pdfmake no re-exporta TDocumentDefinitions ni TVirtualFileSystem desde
// su API pública, pero sí las usa en las firmas de sus funciones exportadas.
// Usamos `import type * as` para obtener el tipo del namespace y extraemos
// los parámetros con Parameters<> — sin necesidad de `any`.
import type * as PdfMakeNS from 'pdfmake/build/pdfmake';
import type { CustomTableLayout, TableCell } from 'pdfmake/build/pdfmake';

type DocDefinition  = Parameters<typeof PdfMakeNS.createPdf>[0];
type VirtualFs      = Parameters<typeof PdfMakeNS.addVirtualFileSystem>[0];
type FontDictionary = Parameters<typeof PdfMakeNS.addFonts>[0];

// ---------------------------------------------------------------------------
// Interfaces públicas para construir el recibo desde el Wizard
// ---------------------------------------------------------------------------
export interface LinhaRecibo {
  concepto: string;
  periodo: string;
  saldo_original: number;
  aplicado: number;
  cubierto_completo: boolean;
}

export interface PadronElectoralPersona {
  dni: string;
  nombres: string;
  apellidos: string;
  codigo_puesto: string | null;
}

export interface PadronElectoralMorosoPdf extends PadronElectoralPersona {
  deuda_total: number;
}

export interface PadronElectoralPdfDatos {
  generado_en: string;
  total_activos: number;
  habiles: PadronElectoralPersona[];
  inhabilitados: PadronElectoralMorosoPdf[];
}

export interface MovimientoBancarioPdfItem {
  fecha: string;
  banco: string;
  cuenta: string;
  tipo: 'Ingreso' | 'Egreso';
  motivo: string | null;
  nro_operacion: string | null;
  monto: number;
}

export interface ReporteMovimientosPdfDatos {
  periodo_desde: string;
  periodo_hasta: string;
  filtro_cuenta: string;
  filtro_tipo: string;
  generado_en: string;
  total_movimientos: number;
  total_ingresos: number;
  total_egresos: number;
  movimiento_neto: number;
  movimientos: MovimientoBancarioPdfItem[];
}

export interface ResumenDeudaPersonaPdfItem {
  tipo: 'Socio' | 'Inquilino';
  identificacion: string;
  nombre: string;
  puesto: string;
  cant_pendientes: number;
  total_pendiente: number;
}

export interface ResumenDeudasPdfDatos {
  generado_en: string;
  filtro_tipo: string;
  filtro_estado: string;
  total_personas: number;
  personas_con_deuda: number;
  deuda_socios: number;
  deuda_inquilinos: number;
  total_pendiente: number;
  personas: ResumenDeudaPersonaPdfItem[];
}

export interface EstadoCuentaFilaPendientePdf {
  periodo: string;
  concepto: string;
  puesto: string;
  monto_original: number;
  ya_pagado: number;
  saldo_pendiente: number;
}

export interface EstadoCuentaFilaPagoPdf {
  fecha: string;
  codigo_transaccion: string;
  metodo_pago: string;
  conceptos: string;
  comprobante: string;
  monto: number;
}

export interface EstadoCuentaFilaCompletoPdf {
  fecha: string;
  tipo: 'Cargo' | 'Pago';
  periodo: string;
  concepto: string;
  comprobante: string;
  cargo: number;
  pago: number;
}

export interface EstadoCuentaIndividualPdfDatos {
  generado_en: string;
  tipo_persona: 'Socio' | 'Inquilino';
  nombre: string;
  dni: string;
  puesto: string;
  sub_vista: 'pendientes' | 'pagos' | 'completo';
  periodo_label: string;
  saldo_pendiente_actual: number;
  saldo_a_favor?: number;
  total_cargos_periodo?: number;
  total_pagos_periodo?: number;
  filas_pendientes?: EstadoCuentaFilaPendientePdf[];
  filas_pagos?: EstadoCuentaFilaPagoPdf[];
  filas_completo?: EstadoCuentaFilaCompletoPdf[];
}

export interface ReciboDatos {
  codigo_transaccion: string;
  /** Identificador documental visible FIN-006 (opcional; si es null se muestra solo codigo_transaccion). */
  numero_documento?: string | null;
  fecha_pago: Date;
  cajero: string;
  nombre_pagador: string;
  tipo_pagador: 'Socio titular' | 'Inquilino';
  dni_pagador: string;
  codigo_puesto: string;
  numero_socio?: string | number;
  metodo_pago: 'Efectivo' | 'Transferencia';
  comprobante: string | null;
  observacion?: string | null;
  detalle: LinhaRecibo[];
  total_pagado: number;
  saldo_a_favor?: number;
  /** Nota informativa para reimpresiones históricas sin snapshot completo de saldo en emisión. */
  advertenciaHistorica?: string | null;
  /** Dinero nuevo ingresado en caja/banco en esta operación (0 si fue 100 % con saldo a favor). */
  monto_recibido?: number;
  /** Saldo a favor acumulado aplicado en esta operación. */
  saldo_utilizado?: number;
  /** Marca el comprobante como copia o reimpresión controlada. */
  esCopia?: boolean;
  /** Número de versión cuando el recibo fue rectificado (> 1). */
  versionRectificada?: number;
  /** Referencia al correlativo o versión original al emitir rectificación/copia. */
  referenciaOriginal?: string;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const MESES_ES = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

function formatFechaLarga(d: Date): string {
  return formatearFechaLargaLima(d);
}

function formatFechaTicket(d: Date): string {
  return formatearFechaTicketLima(d);
}

const FUENTES: FontDictionary = {
  Roboto: {
    normal: 'Roboto-Regular.ttf',
    bold: 'Roboto-Medium.ttf',
    italics: 'Roboto-Italic.ttf',
    bolditalics: 'Roboto-MediumItalic.ttf',
  },
};

function formatFechaArqueo(fechaYYYYMMDD: string): string {
  const [y, m, d] = fechaYYYYMMDD.split('-').map(Number);
  return `${d} de ${MESES_ES[m - 1]} de ${y}`;
}

function formatHoraISO(iso: string): string {
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Colores del ARQUEO (azul institucional — no cambia con la config)
// ---------------------------------------------------------------------------
const C = {
  azul:      '#1E40AF',
  azulClaro: '#2563EB',
  verde:     '#16A34A',
  amber:     '#D97706',
  grisTxt:   '#6B7280',
  grisBorde: '#D1D5DB',
  fondoFila: '#F9FAFB',
  negro:     '#111827',
  grisOsc:   '#374151',
} as const;

// ---------------------------------------------------------------------------
// Colores del RECIBO (verde/dorado — derivados de la config corporativa)
// Se construyen por función para que reflejen color_principal dinámico.
// ---------------------------------------------------------------------------
interface ColoresRecibo {
  primario:   string;   // = color_principal (verde #166534 por defecto)
  acento:     string;   // verde intermedio para tablas
  dorado:     string;   // #D97706 amber-600 — acento cálido
  bordeOro:   string;   // #FBBF24 amber-400 — doble línea
  fondoVerde: string;   // #F0FDF4 green-50  — filas pares
  grisTxt:    string;
  grisBorde:  string;
  negro:      string;
  grisOsc:    string;
}

function coloresRecibo(colorPrincipal: string): ColoresRecibo {
  return {
    primario:   colorPrincipal,
    acento:     '#15803D',  // green-700 — headers de tabla
    dorado:     '#D97706',
    bordeOro:   '#FBBF24',
    fondoVerde: '#F0FDF4',
    grisTxt:    '#6B7280',
    grisBorde:  '#D1D5DB',
    negro:      '#111827',
    grisOsc:    '#374151',
  };
}

// ---------------------------------------------------------------------------
// Servicio
// ---------------------------------------------------------------------------
@Injectable({ providedIn: 'root' })
export class PdfGeneratorService {
  private readonly configSvc = inject(ConfiguracionRecibosService);
  private fontsRegistered = false;

  /** Genera el recibo y lo abre en nueva pestaña del navegador. */
  async generarYAbrir(
    datos: ReciboDatos,
    formato?: FormatoImpresion,
    cfgOverride?: ConfiguracionRecibos,
    sigueVigente?: () => boolean,
  ): Promise<void> {
    const cfg = cfgOverride ?? await this.configSvc.cargar();
    const formatoEfectivo = formato ?? cfg.formato_impresion ?? 'A4';
    const logoUrl = formatoEfectivo === 'TICKET_80MM' ? '/images/logo/logo2_mono.png' : '/images/logo/logo2.png';
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64(logoUrl),
    ]);
    if (sigueVigente && !sigueVigente()) return;
    await pm.createPdf(this.construirDocumento(datos, cfg, logoB64, formatoEfectivo)).open();
  }

  /** Genera el recibo y lo descarga automáticamente. */
  async descargar(datos: ReciboDatos, formato?: FormatoImpresion, cfgOverride?: ConfiguracionRecibos): Promise<void> {
    const cfg = cfgOverride ?? await this.configSvc.cargar();
    const formatoEfectivo = formato ?? cfg.formato_impresion ?? 'A4';
    const logoUrl = formatoEfectivo === 'TICKET_80MM' ? '/images/logo/logo2_mono.png' : '/images/logo/logo2.png';
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64(logoUrl),
    ]);
    const sufijo = formatoEfectivo === 'TICKET_80MM' ? '-ticket' : '';
    await pm.createPdf(this.construirDocumento(datos, cfg, logoB64, formatoEfectivo))
      .download(`recibo-${datos.codigo_transaccion}${sufijo}.pdf`);
  }

  /** Genera el blob del PDF (para visualización directa en iframe/embed de vista previa). */
  async obtenerBlob(datos: ReciboDatos, formato?: FormatoImpresion, cfgOverride?: ConfiguracionRecibos): Promise<Blob> {
    const cfg = cfgOverride ?? await this.configSvc.cargar();
    const formatoEfectivo = formato ?? cfg.formato_impresion ?? 'A4';
    const logoUrl = formatoEfectivo === 'TICKET_80MM' ? '/images/logo/logo2_mono.png' : '/images/logo/logo2.png';
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64(logoUrl),
    ]);
    const docDef = this.construirDocumento(datos, cfg, logoB64, formatoEfectivo);
    return await pm.createPdf(docDef).getBlob();
  }

  /** Convierte una imagen local en base64 para pdfmake. Devuelve null si falla. */
  private async fetchImageAsBase64(url: string): Promise<string | null> {
    try {
      let res = await fetch(url);
      if (!res.ok && url !== '/images/logo/logo2.png') {
        res = await fetch('/images/logo/logo2.png');
      }
      if (!res.ok) return null;
      const blob = await res.blob();
      return await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload  = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch {
      return null;
    }
  }

  // -------------------------------------------------------------------------
  // Arqueo de caja
  // -------------------------------------------------------------------------

  /** Genera el arqueo diario y lo abre en nueva pestaña. */
  async generarArqueoYAbrir(resumen: ArqueoResumen, cajero: string, caja?: EstadoCaja | null): Promise<void> {
    const pm = await this.cargarModulo();
    await pm.createPdf(this.construirDocumentoArqueo(resumen, cajero, caja)).open();
  }

  /** Genera el arqueo diario y lo descarga. */
  async descargarArqueo(resumen: ArqueoResumen, cajero: string): Promise<void> {
    const pm = await this.cargarModulo();
    await pm.createPdf(this.construirDocumentoArqueo(resumen, cajero))
      .download(`arqueo-${resumen.fecha}.pdf`);
  }

  private construirDocumentoArqueo(r: ArqueoResumen, cajero: string, caja?: EstadoCaja | null): DocDefinition {
    const pct = (n: number) =>
      r.total_dia > 0 ? `${((n / r.total_dia) * 100).toFixed(1)}%` : '0.0%';

    // ── Layouts reutilizables ──────────────────────────────────────────────
    const layoutBordes: CustomTableLayout = {
      hLineWidth: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? 1.5 : 0.5,
      vLineWidth: () => 0.5,
      hLineColor: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? C.azul : C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? null : row % 2 === 0 ? C.fondoFila : null),
      paddingTop: () => 3.5,
      paddingBottom: () => 3.5,
      paddingLeft: () => 5,
      paddingRight: () => 5,
    };

    const layoutResumen: CustomTableLayout = {
      hLineWidth: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length || i === node.table.body.length - 1 ? 1.5 : 0.5,
      vLineWidth: () => 0.5,
      hLineColor: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length || i === node.table.body.length - 1 ? C.azul : C.grisBorde,
      vLineColor: () => C.grisBorde,
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 6,
      paddingRight: () => 6,
    };

    const encTH = (t: string, al: 'left' | 'center' | 'right' = 'left', bg: string = C.azulClaro): TableCell =>
      ({ text: t, fontSize: 7.5, bold: true, color: 'white', fillColor: bg, alignment: al });

    const encTHRojo = (t: string, al: 'left' | 'center' | 'right' = 'left'): TableCell =>
      ({ text: t, fontSize: 7.5, bold: true, color: 'white', fillColor: '#B91C1C', alignment: al });

    // ── 1. TABLA KPI SUPERIOR (4 tarjetas compactas) ─────────────────────────
    const saldoColor = r.saldo_neto >= 0 ? C.verde : '#B91C1C';
    const saldoBg    = r.saldo_neto >= 0 ? '#F0FDF4' : '#FEF2F2';
    const kpiTable: DocDefinition = {
      table: {
        widths: ['*', '*', '*', '*'],
        body: [[
          {
            stack: [
              { text: 'INGRESOS TOTALES', fontSize: 7.5, bold: true, color: C.grisTxt },
              { text: `S/ ${r.total_dia.toFixed(2)}`, fontSize: 16, bold: true, color: C.azul, margin: [0, 3, 0, 2] },
              { text: `${r.cantidad_recibos + r.cantidad_ingresos_internos + r.cantidad_recaudacion_tarjeta} cobros válidos`, fontSize: 7.5, color: C.grisTxt },
            ],
            fillColor: '#F0F4FF', margin: [6, 6, 6, 6],
          },
          {
            stack: [
              { text: 'EFECTIVO ESTIMADO', fontSize: 7.5, bold: true, color: '#166534' },
              { text: `S/ ${r.efectivo_fisico_caja.toFixed(2)}`, fontSize: 16, bold: true, color: C.verde, margin: [0, 3, 0, 2] },
              { text: `Cobrado Ef.: S/ ${r.total_efectivo.toFixed(2)}`, fontSize: 7.5, color: '#166534' },
            ],
            fillColor: '#F0FDF4', margin: [6, 6, 6, 6],
          },
          {
            stack: [
              { text: 'EGRESOS DEL DÍA', fontSize: 7.5, bold: true, color: '#92400E' },
              { text: `S/ ${r.total_gastos.toFixed(2)}`, fontSize: 16, bold: true, color: '#D97706', margin: [0, 3, 0, 2] },
              { text: `${r.gastos.length} egreso${r.gastos.length !== 1 ? 's' : ''}`, fontSize: 7.5, color: '#92400E' },
            ],
            fillColor: '#FFFBEB', margin: [6, 6, 6, 6],
          },
          {
            stack: [
              { text: 'SALDO NETO CONTABLE', fontSize: 7.5, bold: true, color: saldoColor },
              { text: `S/ ${r.saldo_neto.toFixed(2)}`, fontSize: 16, bold: true, color: saldoColor, margin: [0, 3, 0, 2] },
              { text: 'Ingresos − Egresos', fontSize: 7.5, color: saldoColor },
            ],
            fillColor: saldoBg, margin: [6, 6, 6, 6],
          },
        ]],
      },
      layout: {
        hLineWidth: () => 1, vLineWidth: () => 1,
        hLineColor: () => C.grisBorde, vLineColor: () => C.grisBorde,
      },
      margin: [0, 0, 0, 12],
    } as unknown as DocDefinition;

    // ── 2. MATRIZ DE RESUMEN CONSOLIDADO (Origen vs Método) ─────────────────
    const filasMatriz: TableCell[][] = [
      [
        { text: '1. Ingresos de Socios', fontSize: 8.5, bold: true, color: '#065F46' },
        { text: `S/ ${r.matrizConsolidada.sociosEfectivo.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.matrizConsolidada.sociosTransferencia.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.matrizConsolidada.sociosTotal.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#065F46', alignment: 'right' as const },
        { text: pct(r.matrizConsolidada.sociosTotal), fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
      ],
      [
        { text: '2. Ingresos de Inquilinos', fontSize: 8.5, bold: true, color: '#1E40AF' },
        { text: `S/ ${r.matrizConsolidada.inquilinosEfectivo.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.matrizConsolidada.inquilinosTransferencia.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.matrizConsolidada.inquilinosTotal.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#1E40AF', alignment: 'right' as const },
        { text: pct(r.matrizConsolidada.inquilinosTotal), fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
      ],
      [
        { text: '3. Otros Ingresos (Caja Rápida)', fontSize: 8.5, bold: true, color: '#92400E' },
        { text: `S/ ${r.matrizConsolidada.otrosEfectivo.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.matrizConsolidada.otrosTransferencia.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.matrizConsolidada.otrosTotal.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#92400E', alignment: 'right' as const },
        { text: pct(r.matrizConsolidada.otrosTotal), fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
      ],
    ];

    if (r.bloquePendientes && r.bloquePendientes.cantidadTotal > 0) {
      filasMatriz.push([
        { text: '4. Pendientes de Clasificación', fontSize: 8.5, bold: true, color: '#B91C1C' },
        { text: `S/ ${r.bloquePendientes.totalEfectivo.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.bloquePendientes.totalTransferencia.toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const },
        { text: `S/ ${r.bloquePendientes.totalGeneral.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#B91C1C', alignment: 'right' as const },
        { text: pct(r.bloquePendientes.totalGeneral), fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
      ]);
    }

    const filaTotalMatriz: TableCell[] = [
      { text: 'TOTAL INGRESOS DEL DÍA', fontSize: 8.5, bold: true, color: C.azul },
      { text: `S/ ${r.matrizConsolidada.totalEfectivo.toFixed(2)}`, fontSize: 8.5, bold: true, color: C.verde, alignment: 'right' as const },
      { text: `S/ ${r.matrizConsolidada.totalTransferencia.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#1D4ED8', alignment: 'right' as const },
      { text: `S/ ${r.matrizConsolidada.totalGeneral.toFixed(2)}`, fontSize: 9.5, bold: true, color: C.azul, alignment: 'right' as const },
      { text: '100.0%', fontSize: 8.5, bold: true, color: C.grisTxt, alignment: 'right' as const },
    ];

    const tablaMatriz: DocDefinition = {
      table: {
        headerRows: 1,
        widths: ['34%', '20%', '20%', '16%', '10%'],
        body: [
          [
            encTH('Origen / Sector Comercial'),
            encTH('Efectivo (Gaveta)', 'right'),
            encTH('Transferencia / QR', 'right'),
            encTH('Total General', 'right'),
            encTH('% Part.', 'right'),
          ],
          ...filasMatriz,
          filaTotalMatriz,
        ],
      },
      layout: layoutResumen,
      margin: [0, 0, 0, 14],
    } as unknown as DocDefinition;

    // ── 3. CONCILIACIÓN DE CAJA FÍSICA Y SALDO CONTABLE ──────────────────────
    const tablaConciliacion: DocDefinition = {
      table: {
        widths: ['48%', '4%', '48%'],
        body: [
          [
            // Columna Izquierda: Cuadre de Gaveta Física
            {
              stack: [
                { text: 'CONCILIACIÓN GAVETA FÍSICA', fontSize: 8, bold: true, color: '#166534', margin: [0, 0, 0, 4] },
                {
                  table: {
                    widths: ['*', '36%'],
                    body: [
                      [{ text: '(+) Saldo Inicial (Apertura)', fontSize: 7.5, color: C.grisOsc }, { text: `S/ ${r.apertura_monto.toFixed(2)}`, fontSize: 7.5, alignment: 'right' as const }],
                      [{ text: '(+) Cobranza en Efectivo', fontSize: 7.5, color: C.grisOsc }, { text: `S/ ${r.total_efectivo.toFixed(2)}`, fontSize: 7.5, alignment: 'right' as const }],
                      [{ text: '(−) Egresos en Efectivo', fontSize: 7.5, color: '#B91C1C' }, { text: `S/ ${r.total_gastos.toFixed(2)}`, fontSize: 7.5, color: '#B91C1C', alignment: 'right' as const }],
                      [{ text: '(−) Faltantes / (+) Sobrantes', fontSize: 7.5, color: C.grisOsc }, { text: `S/ ${(r.total_sobrantes - r.total_faltantes).toFixed(2)}`, fontSize: 7.5, alignment: 'right' as const }],
                      [{ text: '(=) EFECTIVO ESTIMADO EN GAVETA', fontSize: 8.5, bold: true, color: '#166534', fillColor: '#F0FDF4' }, { text: `S/ ${r.efectivo_fisico_caja.toFixed(2)}`, fontSize: 9, bold: true, color: '#166534', alignment: 'right' as const, fillColor: '#F0FDF4' }],
                    ],
                  },
                  layout: 'noBorders',
                },
              ],
            },
            // Separador vertical
            { text: '' },
            // Columna Derecha: Conciliación Contable Total
            {
              stack: [
                { text: 'CONCILIACIÓN CONTABLE TOTAL', fontSize: 8, bold: true, color: C.azul, margin: [0, 0, 0, 4] },
                {
                  table: {
                    widths: ['*', '36%'],
                    body: [
                      [{ text: '(+) Total Ingresos del Día', fontSize: 7.5, color: C.grisOsc }, { text: `S/ ${r.total_dia.toFixed(2)}`, fontSize: 7.5, alignment: 'right' as const }],
                      [{ text: '(−) Total Egresos del Día', fontSize: 7.5, color: '#B91C1C' }, { text: `S/ ${r.total_gastos.toFixed(2)}`, fontSize: 7.5, color: '#B91C1C', alignment: 'right' as const }],
                      [{ text: '(=) SALDO NETO DEL DÍA', fontSize: 8.5, bold: true, color: saldoColor, fillColor: saldoBg }, { text: `S/ ${r.saldo_neto.toFixed(2)}`, fontSize: 9, bold: true, color: saldoColor, alignment: 'right' as const, fillColor: saldoBg }],
                      [{ text: '• Cobros Efectivo', fontSize: 7, color: C.grisTxt }, { text: `S/ ${r.total_efectivo.toFixed(2)}`, fontSize: 7, color: C.grisTxt, alignment: 'right' as const }],
                      [{ text: '• Transferencias (Banco)', fontSize: 7, color: C.grisTxt }, { text: `S/ ${r.total_transferencia.toFixed(2)}`, fontSize: 7, color: C.grisTxt, alignment: 'right' as const }],
                    ],
                  },
                  layout: 'noBorders',
                },
              ],
            },
          ],
        ],
      },
      layout: {
        hLineWidth: () => 0.5, vLineWidth: () => 0,
        hLineColor: () => C.grisBorde,
        paddingTop: () => 4, paddingBottom: () => 4,
        paddingLeft: () => 4, paddingRight: () => 4,
      },
      margin: [0, 0, 0, 14],
    } as unknown as DocDefinition;

    // ── 4. DESGLOSE POR CONCEPTO COMERCIAL ──────────────────────────────────
    const filasConcepto: TableCell[][] = r.por_concepto.map((c: ArqueoConcepto) => [
      { text: c.concepto, fontSize: 8, color: C.grisOsc },
      { text: String(c.cantidad), fontSize: 8, color: C.grisOsc, alignment: 'center' as const },
      { text: `S/ ${c.monto.toFixed(2)}`, fontSize: 8, bold: true, color: C.negro, alignment: 'right' as const },
      { text: pct(c.monto), fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
    ]);

    const filaTotalConcepto: TableCell[] = [
      { text: 'TOTAL', fontSize: 8.5, bold: true, color: C.azul },
      { text: String(r.por_concepto.reduce((s, c) => s + c.cantidad, 0)),
        fontSize: 8.5, bold: true, color: C.azul, alignment: 'center' as const },
      { text: `S/ ${r.total_dia.toFixed(2)}`, fontSize: 9, bold: true, color: C.azulClaro, alignment: 'right' as const },
      { text: '100.0%', fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
    ];

    const tablaConceptos: DocDefinition = (r.por_concepto.length > 0
      ? {
          table: {
            headerRows: 1,
            widths: ['*', '14%', '20%', '14%'],
            body: [
              [encTH('Concepto'), encTH('Recibos', 'center'), encTH('Monto', 'right'), encTH('% Día', 'right')],
              ...filasConcepto,
              filaTotalConcepto,
            ],
          },
          layout: layoutBordes,
          margin: [0, 0, 0, 14],
        }
      : { text: 'Sin cobros en esta fecha.', fontSize: 8, color: C.grisTxt, margin: [0, 0, 0, 14], italics: true }
    ) as unknown as DocDefinition;

    // ── 5. SECCIÓN DE FIRMAS DE CONFORMIDAD ───────────────────────────────────
    const seccionFirmas: DocDefinition = {
      columns: [
        {
          width: '32%',
          stack: [
            { text: '\n\n' },
            { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 130, y2: 0, lineWidth: 0.75, lineColor: '#9CA3AF', dash: { length: 3 } }] },
            { text: 'Cajero(a) Responsable', fontSize: 7, color: '#9CA3AF', margin: [0, 2, 0, 0] },
            { text: cajero, fontSize: 8, bold: true, color: C.grisOsc, margin: [0, 1, 0, 0] },
          ],
        },
        {
          width: '32%',
          stack: [
            { text: '\n\n' },
            { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 130, y2: 0, lineWidth: 0.75, lineColor: '#9CA3AF', dash: { length: 3 } }] },
            { text: 'Administración / Gerencia', fontSize: 7, color: '#9CA3AF', margin: [0, 2, 0, 0] },
            { text: 'V°B° Administración', fontSize: 8, bold: true, color: C.grisOsc, margin: [0, 1, 0, 0] },
          ],
        },
        {
          width: '36%',
          alignment: 'center',
          stack: [
            {
              table: {
                widths: ['*'],
                body: [[{
                  text: 'CONSEJO DE VIGILANCIA\n☐ Conforme   ☐ Con observaciones',
                  fontSize: 7.5, color: C.grisOsc, alignment: 'center' as const, margin: [6, 4, 6, 4],
                }]],
              },
              layout: {
                hLineWidth: () => 0.75, vLineWidth: () => 0.75,
                hLineColor: () => C.grisBorde, vLineColor: () => C.grisBorde,
              },
              margin: [10, 8, 0, 0],
            },
          ],
        },
      ],
      margin: [0, 6, 0, 0],
    } as unknown as DocDefinition;

    // ═════════════════════════════════════════════════════════════════════════
    // PÁGINAS 2+: DETALLE OPERATIVO DE RECIBOS (EXCLUYENDO ANULADOS)
    // ═════════════════════════════════════════════════════════════════════════

    const construirTablaSubgrupo = (
      subgrupo: SubgrupoMetodo,
      nombreSubgrupo: string,
      colorHeader: string,
      labelPagador: string,
    ): DocDefinition[] => {
      if (subgrupo.cantidad === 0) return [];

      const filas: TableCell[][] = subgrupo.recibos.map((p: ArqueoPago) => [
        { text: formatHoraISO(p.fecha_pago), fontSize: 7.5, color: C.grisOsc, alignment: 'center' as const },
        {
          text: p.codigo_transaccion,
          fontSize: 7.5,
          bold: true,
          color: p.es_recaudacion_tarjeta ? C.verde : p.es_ingreso_interno ? '#7C3AED' : C.azulClaro,
        },
        { text: p.pagador, fontSize: 7.5, color: C.grisOsc },
        { text: p.codigo_puesto, fontSize: 7.5, color: C.grisOsc, alignment: 'center' as const },
        { text: p.conceptos.join(', '), fontSize: 7, color: C.grisTxt },
        { text: `S/ ${p.monto_total.toFixed(2)}`, fontSize: 7.5, bold: true, color: C.negro, alignment: 'right' as const },
      ]);

      const filaSubtotal: TableCell[] = [
        {
          text: `Subtotal ${nombreSubgrupo} (${subgrupo.cantidad} cobros):`,
          fontSize: 7.5,
          bold: true,
          color: colorHeader,
          colSpan: 5,
          alignment: 'right' as const,
        },
        {}, {}, {}, {},
        {
          text: `S/ ${subgrupo.subtotal.toFixed(2)}`,
          fontSize: 8,
          bold: true,
          color: colorHeader,
          alignment: 'right' as const,
        },
      ];

      return [
        {
          text: `Cobros en ${subgrupo.metodo} (${subgrupo.cantidad} cobros)`,
          fontSize: 8,
          bold: true,
          color: subgrupo.metodo === 'Efectivo' ? '#166534' : '#1D4ED8',
          margin: [0, 4, 0, 3],
        } as unknown as DocDefinition,
        {
          table: {
            headerRows: 1,
            dontBreakRows: true,
            widths: ['8%', '18%', '26%', '9%', '*', '13%'],
            body: [
              [
                encTH('Hora', 'center', colorHeader),
                encTH('Código', 'left', colorHeader),
                encTH(labelPagador, 'left', colorHeader),
                encTH('Puesto', 'center', colorHeader),
                encTH('Conceptos', 'left', colorHeader),
                encTH('Monto', 'right', colorHeader),
              ],
              ...filas,
              filaSubtotal,
            ],
          },
          layout: layoutBordes,
          margin: [0, 0, 0, 8],
        } as unknown as DocDefinition,
      ];
    };

    const construirSeccionBloque = (
      bloque: BloqueIngresos,
      colorTema: string,
      labelPagador: string,
    ): DocDefinition[] => {
      const elementos: DocDefinition[] = [
        {
          text: bloque.titulo.toUpperCase(),
          fontSize: 9,
          bold: true,
          color: colorTema,
          margin: [0, 8, 0, 2],
        } as unknown as DocDefinition,
      ];

      if (bloque.cantidadTotal === 0) {
        elementos.push({
          text: 'Sin cobros registrados para este sector en esta fecha.',
          fontSize: 7.5,
          italics: true,
          color: C.grisTxt,
          margin: [0, 2, 0, 8],
        } as unknown as DocDefinition);
        return elementos;
      }

      elementos.push(
        ...construirTablaSubgrupo(bloque.subgrupoEfectivo, `${bloque.titulo} (Efectivo)`, colorTema, labelPagador),
        ...construirTablaSubgrupo(bloque.subgrupoTransferencia, `${bloque.titulo} (Transferencia)`, colorTema, labelPagador),
      );

      // Resumen del bloque
      elementos.push({
        table: {
          widths: ['*'],
          body: [[{
            text: `TOTAL ${bloque.titulo.toUpperCase()}: S/ ${bloque.totalGeneral.toFixed(2)}  (Efectivo: S/ ${bloque.totalEfectivo.toFixed(2)}  ·  Transferencia: S/ ${bloque.totalTransferencia.toFixed(2)}  ·  ${bloque.cantidadTotal} cobros)`,
            fontSize: 8,
            bold: true,
            color: colorTema,
            fillColor: colorTema === '#059669' ? '#ECFDF5' : colorTema === '#2563EB' ? '#EFF6FF' : '#FFFBEB',
            alignment: 'right' as const,
            margin: [4, 3, 4, 3],
          }]],
        },
        layout: 'noBorders',
        margin: [0, 0, 0, 10],
      } as unknown as DocDefinition);

      return elementos;
    };

    // ── Bloque 1: Socios ───────────────────────────────────────────────────
    const seccionSocios = construirSeccionBloque(r.bloqueSocios, '#059669', 'Socio Titular');

    // ── Bloque 2: Inquilinos ───────────────────────────────────────────────
    const seccionInquilinos = construirSeccionBloque(r.bloqueInquilinos, '#2563EB', 'Inquilino');

    // ── Bloque 3: Otros Ingresos (Caja Rápida) ─────────────────────────────
    const seccionOtros = construirSeccionBloque(r.bloqueOtros, '#D97706', 'Concepto / Detalle');

    // ── Bloque Control: Pendientes ─────────────────────────────────────────
    const seccionPendientes = (r.bloquePendientes && r.bloquePendientes.cantidadTotal > 0)
      ? construirSeccionBloque(r.bloquePendientes, '#B91C1C', 'Pagador')
      : [];

    // ── Sección de Egresos (Gastos) ────────────────────────────────────────
    const filasGastos: TableCell[][] = r.gastos.map((g: GastoArqueoRow) => [
      { text: g.fecha, fontSize: 7.5, color: C.grisOsc },
      { text: g.comprobante_ref ?? '—', fontSize: 7.5, color: C.grisOsc },
      { text: g.responsable ?? '—', fontSize: 7.5, color: C.grisOsc },
      { text: g.categoria_nombre, fontSize: 7.5, color: C.grisOsc },
      { text: g.descripcion ?? '—', fontSize: 7, color: C.grisTxt },
      { text: `S/ ${g.monto.toFixed(2)}`, fontSize: 7.5, bold: true, color: '#B91C1C', alignment: 'right' as const },
    ]);

    const filaTotalGastos: TableCell[] = [
      { text: 'TOTAL EGRESOS DEL DÍA', fontSize: 8, bold: true, color: '#B91C1C', colSpan: 5, alignment: 'right' as const },
      {}, {}, {}, {},
      { text: `S/ ${r.total_gastos.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#B91C1C', alignment: 'right' as const },
    ];

    const seccionGastos: DocDefinition[] = r.gastos.length > 0
      ? [
          { text: 'EGRESOS DEL DÍA (SALIDAS DE CAJA FÍSICA)', fontSize: 9, bold: true, color: '#B91C1C', margin: [0, 8, 0, 3] } as unknown as DocDefinition,
          {
            table: {
              headerRows: 1,
              dontBreakRows: true,
              widths: ['10%', '15%', '18%', '16%', '*', '13%'],
              body: [
                [
                  encTHRojo('Fecha'),
                  encTHRojo('Comprobante'),
                  encTHRojo('Responsable'),
                  encTHRojo('Categoría'),
                  encTHRojo('Detalle'),
                  encTHRojo('Monto', 'right'),
                ],
                ...filasGastos,
                filaTotalGastos,
              ],
            },
            layout: {
              ...layoutBordes,
              hLineColor: (i: number, node: { table: { body: unknown[] } }) =>
                i === 0 || i === node.table.body.length ? '#B91C1C' : C.grisBorde,
            } as CustomTableLayout,
            margin: [0, 0, 0, 10],
          } as unknown as DocDefinition,
        ]
      : [];

    // ── Sección de Ajustes Físicos (Faltantes / Sobrantes) ──────────────────
    const seccionAjustes: DocDefinition[] = r.ajustes.length > 0
      ? [
          { text: 'AJUSTES DE CUADRE FÍSICO (FALTANTES / SOBRANTES)', fontSize: 8.5, bold: true, color: '#92400E', margin: [0, 6, 0, 3] } as unknown as DocDefinition,
          {
            table: {
              headerRows: 1,
              dontBreakRows: true,
              widths: ['20%', '*', '20%'],
              body: [
                [
                  encTH('Tipo Ajuste', 'left', '#D97706'),
                  encTH('Descripción', 'left', '#D97706'),
                  encTH('Monto', 'right', '#D97706'),
                ],
                ...r.ajustes.map((a: CajaAjuste) => [
                  { text: a.tipo === 'FALTANTE' ? '− FALTANTE' : '+ SOBRANTE', fontSize: 7.5, bold: true, color: a.tipo === 'FALTANTE' ? '#B91C1C' : '#059669' },
                  { text: a.descripcion ?? '—', fontSize: 7.5, color: C.grisOsc },
                  { text: `${a.tipo === 'FALTANTE' ? '−' : '+'} S/ ${a.monto.toFixed(2)}`, fontSize: 7.5, bold: true, color: a.tipo === 'FALTANTE' ? '#B91C1C' : '#059669', alignment: 'right' as const },
                ]),
              ],
            },
            layout: layoutBordes,
            margin: [0, 0, 0, 10],
          } as unknown as DocDefinition,
        ]
      : [];

    // ── Documento Completo ─────────────────────────────────────────────────
    return {
      pageSize: 'A4',
      pageMargins: [35, 40, 35, 45],
      defaultStyle: { font: 'Roboto', fontSize: 8.5, lineHeight: 1.25 },

      content: [
        // ── PÁGINA 1: RESUMEN EJECUTIVO ──────────────────────────────────────
        {
          alignment: 'center',
          stack: [
            { text: 'COOPERATIVA DE COMERCIANTES PRIMERO DE MAYO', fontSize: 11, bold: true, color: C.grisTxt },
            { text: 'A R Q U E O   D E   C A J A   D I A R I O', fontSize: 16, bold: true, color: C.azul, margin: [0, 2, 0, 2] },
            { text: 'Reporte Oficial de Cuadre Diario de Ingresos y Egresos', fontSize: 8, color: C.grisTxt },
          ],
        },
        {
          canvas: [{ type: 'line', x1: 0, y1: 2, x2: 525, y2: 2, lineWidth: 2, lineColor: C.azulClaro }],
          margin: [0, 4, 0, 8],
        },
        {
          columns: [
            { text: `Fecha del Arqueo: ${formatFechaArqueo(r.fecha)}`, fontSize: 9.5, bold: true, color: C.negro },
            { text: `Cajero: ${cajero}`, fontSize: 8.5, color: C.grisOsc, alignment: 'center' as const },
            { text: `Emisión: ${new Date().toLocaleString('es-PE')}`, fontSize: 7.5, color: C.grisTxt, alignment: 'right' as const },
          ],
          margin: [0, 0, 0, 10],
        },

        // Tarjetas KPI
        kpiTable,

        ...(caja ? [{
          stack: [
            { text: `ARQUEO DE CAJA · FUENTE DEL SERVIDOR (${caja.moneda})`, bold: true, color: C.azul },
            { text: `Caja global · ${caja.apertura_confirmada ? 'Apertura confirmada' : 'Apertura pendiente'} · ${caja.indeterminados} operaciones indeterminadas`, fontSize: 8 },
            {
              table: { widths: ['*', 115], body: indicadoresCaja(caja).map(fila => [
                { text: fila.etiqueta, fontSize: 8 },
                { text: fila.valor == null ? 'Indeterminado' : fila.valor.toFixed(2), fontSize: 8, alignment: 'right' as const },
              ]) },
              layout: 'lightHorizontalLines',
            },
          ],
          margin: [0, 0, 0, 10] as [number, number, number, number],
        }] : []),

        // Cuadro de Resumen Consolidado (Matriz Origen vs Método)
        { text: 'RESUMEN CONSOLIDADO DE INGRESOS (POR ORIGEN Y MÉTODO)', fontSize: 8.5, bold: true, color: C.azul, margin: [0, 0, 0, 3] },
        tablaMatriz,

        // Conciliación de Caja Física y Saldo Contable
        tablaConciliacion,

        // Desglose por Concepto Comercial
        { text: 'DESGLOSE POR CONCEPTO DE INGRESOS', fontSize: 8.5, bold: true, color: C.azul, margin: [0, 0, 0, 3] },
        tablaConceptos,

        // Espacio para Firmas
        seccionFirmas,

        // Salto de página para el detalle operativo
        { text: '', pageBreak: 'before' },

        // ── PÁGINAS 2+: DETALLE OPERATIVO PARA AUDITORÍA ───────────────────────
        {
          columns: [
            { text: 'DETALLE OPERATIVO DE INGRESOS Y EGRESOS', fontSize: 10, bold: true, color: C.azul },
            { text: `Fecha: ${formatFechaArqueo(r.fecha)}`, fontSize: 8.5, color: C.grisOsc, alignment: 'right' as const },
          ],
          margin: [0, 0, 0, 4],
        },
        {
          text: '* Todos los recibos y cobros listados a continuación corresponden a operaciones vigentes. Los movimientos anulados han sido excluidos del arqueo.',
          fontSize: 7,
          italics: true,
          color: C.grisTxt,
          margin: [0, 0, 0, 8],
        },

        // Bloque 1: Socios
        ...seccionSocios,

        // Bloque 2: Inquilinos
        ...seccionInquilinos,

        // Bloque 3: Otros Ingresos
        ...seccionOtros,

        // Bloque 4: Pendientes (si existen)
        ...seccionPendientes,

        // Egresos del Día
        ...seccionGastos,

        // Ajustes Físicos
        ...seccionAjustes,
      ],

      footer: (currentPage: number, pageCount: number) => ({
        stack: [
          { canvas: [{ type: 'line', x1: 35, y1: 0, x2: 560, y2: 0, lineWidth: 0.5, lineColor: C.grisBorde }] },
          {
            columns: [
              { text: `Arqueo de Caja — ${formatFechaArqueo(r.fecha)} — Cooperativa Primero de Mayo`, fontSize: 7, color: '#9CA3AF', margin: [35, 4, 0, 0] },
              { text: `Página ${currentPage} de ${pageCount}`, fontSize: 7, color: '#9CA3AF', alignment: 'right' as const, margin: [0, 4, 35, 0] },
            ],
          },
        ],
      }),

    } as unknown as DocDefinition;
  }

  // -------------------------------------------------------------------------
  // Padrón Electoral (Asambleas)
  // -------------------------------------------------------------------------

  /** Genera el padrón electoral (hábiles/inhabilitados) y lo abre en nueva pestaña. */
  async generarPadronElectoralYAbrir(datos: PadronElectoralPdfDatos): Promise<void> {
    const pm = await this.cargarModulo();
    await pm.createPdf(this.construirDocumentoPadronElectoral(datos)).open();
  }

  /** Genera el padrón electoral y lo descarga. */
  async descargarPadronElectoral(datos: PadronElectoralPdfDatos): Promise<void> {
    const pm = await this.cargarModulo();
    await pm.createPdf(this.construirDocumentoPadronElectoral(datos))
      .download(`padron-electoral-${new Date().toISOString().slice(0, 10)}.pdf`);
  }

  private construirDocumentoPadronElectoral(d: PadronElectoralPdfDatos): DocDefinition {
    const layoutBordes: CustomTableLayout = {
      hLineWidth: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? 1.5 : 0.5,
      vLineWidth: () => 0.5,
      hLineColor: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? C.azul : C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? null : row % 2 === 0 ? C.fondoFila : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 6,
      paddingRight: () => 6,
    };

    const encTH = (t: string, al: 'left' | 'center' | 'right' = 'left'): TableCell =>
      ({ text: t, fontSize: 7.5, bold: true, color: 'white', fillColor: C.azulClaro, alignment: al });

    const encTHRojo = (t: string, al: 'left' | 'center' | 'right' = 'left'): TableCell =>
      ({ text: t, fontSize: 7.5, bold: true, color: 'white', fillColor: '#B91C1C', alignment: al });

    const filasHabiles: TableCell[][] = d.habiles.map(s => [
      { text: `${s.apellidos}, ${s.nombres}`, fontSize: 8, color: C.negro },
      { text: s.dni, fontSize: 8, color: C.grisTxt, alignment: 'center' as const },
      { text: s.codigo_puesto ?? '—', fontSize: 8, color: C.grisTxt, alignment: 'center' as const },
    ]);

    const filasInhabilitados: TableCell[][] = d.inhabilitados.map(s => [
      { text: `${s.apellidos}, ${s.nombres}`, fontSize: 8, color: C.negro },
      { text: s.dni, fontSize: 8, color: C.grisTxt, alignment: 'center' as const },
      { text: s.codigo_puesto ?? '—', fontSize: 8, color: C.grisTxt, alignment: 'center' as const },
      { text: `S/ ${s.deuda_total.toFixed(2)}`, fontSize: 8, bold: true, color: '#B91C1C', alignment: 'right' as const },
    ]);

    const totalDeuda = d.inhabilitados.reduce((s, r) => s + r.deuda_total, 0);
    const filaTotalDeuda: TableCell[] = [
      { text: 'TOTAL DEUDA PENDIENTE', fontSize: 8.5, bold: true, color: C.negro, colSpan: 3, fillColor: '#FEF2F2' },
      {}, {},
      { text: `S/ ${totalDeuda.toFixed(2)}`, fontSize: 8.5, bold: true, color: '#B91C1C', alignment: 'right' as const, fillColor: '#FEF2F2' },
    ];

    return {
      pageSize: 'A4',
      pageMargins: [40, 48, 40, 60],
      defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.3 },

      content: [
        {
          alignment: 'center',
          stack: [
            { text: 'COOPERATIVA DE COMERCIANTES', fontSize: 12, color: C.grisTxt },
            { text: 'PRIMERO DE MAYO', fontSize: 20, bold: true, color: C.azul, margin: [0, 2, 0, 3] },
            { text: 'Mercado Municipal', fontSize: 9, color: C.grisTxt },
          ],
        },
        {
          canvas: [{ type: 'line', x1: 0, y1: 4, x2: 515, y2: 4, lineWidth: 2.5, lineColor: C.azulClaro }],
          margin: [0, 8, 0, 10],
        },
        {
          table: { widths: ['*'], body: [[{
            text: 'P A D R Ó N   E L E C T O R A L   —   A S A M B L E A',
            fontSize: 13, bold: true, alignment: 'center', color: 'white',
            fillColor: C.azulClaro, margin: [0, 8, 0, 8],
          }]] },
          layout: 'noBorders',
          margin: [0, 0, 0, 10],
        },
        {
          columns: [
            { text: `Socios activos: ${d.total_activos}`, fontSize: 10, bold: true, color: C.negro },
            { text: `Hábiles: ${d.habiles.length}  ·  Inhabilitados: ${d.inhabilitados.length}`, fontSize: 9, color: C.grisOsc, alignment: 'center' as const },
            { text: `Generado: ${new Date(d.generado_en).toLocaleString('es-PE')}`, fontSize: 8, color: C.grisTxt, alignment: 'right' as const },
          ],
          margin: [0, 0, 0, 12],
        },

        { text: `SOCIOS HÁBILES (AL DÍA) — ${d.habiles.length}`, fontSize: 9, bold: true, decoration: 'underline', color: C.verde, margin: [0, 0, 0, 5] },
        d.habiles.length > 0
          ? {
              table: {
                headerRows: 1,
                widths: ['*', '22%', '18%'],
                body: [
                  [encTH('Socio'), encTH('DNI', 'center'), encTH('Puesto', 'center')],
                  ...filasHabiles,
                ],
              },
              layout: layoutBordes,
              margin: [0, 0, 0, 20],
            }
          : { text: 'Sin socios hábiles.', fontSize: 9, color: C.grisTxt, margin: [0, 0, 0, 20], italics: true },

        { text: `SOCIOS INHABILITADOS (MOROSOS) — ${d.inhabilitados.length}`, fontSize: 9, bold: true, decoration: 'underline', color: '#B91C1C', margin: [0, 0, 0, 5] },
        d.inhabilitados.length > 0
          ? {
              table: {
                headerRows: 1,
                widths: ['*', '18%', '15%', '18%'],
                body: [
                  [encTHRojo('Socio'), encTHRojo('DNI', 'center'), encTHRojo('Puesto', 'center'), encTHRojo('Deuda', 'right')],
                  ...filasInhabilitados,
                  filaTotalDeuda,
                ],
              },
              layout: layoutBordes,
            }
          : { text: 'Sin socios inhabilitados. Padrón al día.', fontSize: 9, color: C.verde, italics: true },
      ],

      footer: (currentPage: number, pageCount: number, _ps: unknown) => ({
        stack: [
          { canvas: [{ type: 'line', x1: 40, y1: 0, x2: 555, y2: 0, lineWidth: 0.5, lineColor: C.grisBorde }] },
          {
            columns: [
              { text: 'Padrón Electoral — Cooperativa Primero de Mayo', fontSize: 7, color: '#9CA3AF', margin: [40, 4, 0, 0] },
              { text: `Página ${currentPage} de ${pageCount}`, fontSize: 7, color: '#9CA3AF', alignment: 'right', margin: [0, 4, 40, 0] },
            ],
          },
        ],
      }),

    } as unknown as DocDefinition;
  }

  // -------------------------------------------------------------------------
  // Reporte de Movimientos Bancarios
  // -------------------------------------------------------------------------

  /** Genera el reporte de movimientos bancarios y lo abre en nueva pestaña. */
  async generarReporteMovimientosYAbrir(datos: ReporteMovimientosPdfDatos): Promise<void> {
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64('/images/logo/logo2.png'),
    ]);
    await pm.createPdf(this.construirDocumentoReporteMovimientos(datos, logoB64)).open();
  }

  /** Genera el reporte de movimientos bancarios y lo descarga. */
  async descargarReporteMovimientos(datos: ReporteMovimientosPdfDatos): Promise<void> {
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64('/images/logo/logo2.png'),
    ]);
    const filename = `reporte-movimientos-${datos.periodo_desde}-a-${datos.periodo_hasta}.pdf`;
    await pm.createPdf(this.construirDocumentoReporteMovimientos(datos, logoB64)).download(filename);
  }

  private construirDocumentoReporteMovimientos(d: ReporteMovimientosPdfDatos, logoB64: string | null): DocDefinition {
    const layoutBordes: CustomTableLayout = {
      hLineWidth: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? 1.5 : 0.5,
      vLineWidth: () => 0.5,
      hLineColor: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? C.azul : C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? null : row % 2 === 0 ? C.fondoFila : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 6,
      paddingRight: () => 6,
    };

    const layoutBordesResumen: CustomTableLayout = {
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      hLineColor: () => C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? '#F3F4F6' : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 6,
      paddingRight: () => 6,
    };

    const encTH = (t: string, al: 'left' | 'center' | 'right' = 'left'): TableCell =>
      ({ text: t, fontSize: 8, bold: true, color: 'white', fillColor: C.azulClaro, alignment: al });

    const filasMovimientos: TableCell[][] = d.movimientos.map(m => [
      { text: m.fecha, fontSize: 8, color: C.grisTxt, alignment: 'center' as const },
      {
        stack: [
          { text: m.banco, fontSize: 8, bold: true, color: C.negro },
          { text: m.cuenta, fontSize: 7, color: C.grisTxt },
        ],
      },
      {
        text: m.tipo,
        fontSize: 7.5,
        bold: true,
        alignment: 'center' as const,
        color: m.tipo === 'Ingreso' ? C.verde : '#B91C1C',
      },
      { text: m.motivo || '—', fontSize: 8, color: C.grisOsc },
      { text: m.nro_operacion || '—', fontSize: 7.5, alignment: 'center' as const, color: C.grisTxt },
      {
        text: `${m.tipo === 'Ingreso' ? '+' : '−'} S/ ${m.monto.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        fontSize: 8,
        bold: true,
        alignment: 'right' as const,
        color: m.tipo === 'Ingreso' ? C.verde : '#B91C1C',
      },
    ]);

    const headerColumns: unknown[] = [];
    if (logoB64) {
      headerColumns.push({
        image: logoB64,
        width: 48,
        fit: [48, 48],
        margin: [0, 0, 12, 0],
      });
    }
    headerColumns.push({
      width: '*',
      stack: [
        { text: 'COOPERATIVA DE SERVICIOS ESPECIALES PRIMERO DE MAYO LTDA.', fontSize: 13, bold: true, color: C.azul },
        { text: 'REPORTE DE MOVIMIENTOS BANCARIOS', fontSize: 11, bold: true, color: C.negro, margin: [0, 2, 0, 2] },
        { text: `Período: ${d.periodo_desde} al ${d.periodo_hasta}   ·   Cuenta: ${d.filtro_cuenta}   ·   Tipo: ${d.filtro_tipo}`, fontSize: 8.5, color: C.grisTxt },
      ],
    });
    headerColumns.push({
      width: 'auto',
      alignment: 'right',
      stack: [
        { text: `Generado: ${d.generado_en}`, fontSize: 8, color: C.grisTxt },
      ],
    });

    const bodyTabla: TableCell[][] = [
      [
        encTH('Fecha', 'center'),
        encTH('Banco / Cuenta'),
        encTH('Tipo', 'center'),
        encTH('Motivo / Detalle'),
        encTH('N.º Operación', 'center'),
        encTH('Monto', 'right'),
      ],
    ];

    if (filasMovimientos.length > 0) {
      bodyTabla.push(...filasMovimientos);
    } else {
      bodyTabla.push([
        {
          text: 'No se encontraron movimientos bancarios para el período seleccionado.',
          colSpan: 6,
          alignment: 'center' as const,
          fontSize: 8.5,
          color: C.grisTxt,
          italics: true,
          margin: [0, 10, 0, 10],
        },
        {}, {}, {}, {}, {},
      ]);
    }

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      pageMargins: [35, 35, 35, 45],
      defaultStyle: { font: 'Roboto', fontSize: 8.5, lineHeight: 1.25 },

      content: [
        { columns: headerColumns, margin: [0, 0, 0, 8] },
        {
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: 772, y2: 0, lineWidth: 1.5, lineColor: C.azulClaro }],
          margin: [0, 0, 0, 10],
        },
        // Resumen
        {
          table: {
            widths: ['25%', '25%', '25%', '25%'],
            body: [
              [
                { text: 'TOTAL MOVIMIENTOS', fontSize: 7.5, bold: true, color: C.grisTxt, alignment: 'center' },
                { text: 'TOTAL INGRESOS', fontSize: 7.5, bold: true, color: C.verde, alignment: 'center' },
                { text: 'TOTAL EGRESOS', fontSize: 7.5, bold: true, color: '#B91C1C', alignment: 'center' },
                { text: 'MOVIMIENTO NETO DEL PERÍODO', fontSize: 7.5, bold: true, color: C.azul, alignment: 'center' },
              ],
              [
                { text: `${d.total_movimientos}`, fontSize: 11, bold: true, color: C.negro, alignment: 'center' },
                { text: `+ S/ ${d.total_ingresos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 11, bold: true, color: C.verde, alignment: 'center' },
                { text: `− S/ ${d.total_egresos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 11, bold: true, color: '#B91C1C', alignment: 'center' },
                { text: `${d.movimiento_neto >= 0 ? '+' : '−'} S/ ${Math.abs(d.movimiento_neto).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 11, bold: true, color: d.movimiento_neto >= 0 ? C.azul : '#B91C1C', alignment: 'center' },
              ],
            ],
          },
          layout: layoutBordesResumen,
          margin: [0, 0, 0, 12],
        },
        // Tabla de datos
        {
          table: {
            headerRows: 1,
            widths: ['9%', '21%', '9%', '38%', '11%', '12%'],
            body: bodyTabla,
          },
          layout: layoutBordes,
        },
      ],

      footer: (currentPage: number, pageCount: number, _ps: unknown) => ({
        stack: [
          { canvas: [{ type: 'line', x1: 35, y1: 0, x2: 807, y2: 0, lineWidth: 0.5, lineColor: C.grisBorde }] },
          {
            columns: [
              { text: 'Reporte de Movimientos Bancarios — Cooperativa Primero de Mayo', fontSize: 7, color: '#9CA3AF', margin: [35, 4, 0, 0] },
              { text: `Página ${currentPage} de ${pageCount}`, fontSize: 7, color: '#9CA3AF', alignment: 'right', margin: [0, 4, 35, 0] },
            ],
          },
        ],
      }),

    } as unknown as DocDefinition;
  }

  // -------------------------------------------------------------------------
  // Reporte de Estados de Cuenta — Resumen Consolidado de Deudas
  // -------------------------------------------------------------------------

  /** Genera el resumen consolidado de deudas en PDF y lo descarga. */
  async descargarPdfResumenDeudas(datos: ResumenDeudasPdfDatos): Promise<void> {
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64('/images/logo/logo2.png'),
    ]);
    const cleanFecha = datos.generado_en.replace(/[^a-zA-Z0-9-]/g, '_');
    const filename = `resumen-deudas-${datos.filtro_tipo.toLowerCase()}-${cleanFecha}.pdf`;
    await pm.createPdf(this.construirDocumentoResumenDeudas(datos, logoB64)).download(filename);
  }

  private construirDocumentoResumenDeudas(d: ResumenDeudasPdfDatos, logoB64: string | null): DocDefinition {
    const layoutBordes: CustomTableLayout = {
      hLineWidth: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? 1.5 : 0.5,
      vLineWidth: () => 0.5,
      hLineColor: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? C.azul : C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? null : row % 2 === 0 ? C.fondoFila : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 5,
      paddingRight: () => 5,
    };

    const layoutResumen: CustomTableLayout = {
      hLineWidth: () => 0.5,
      vLineWidth: () => 0.5,
      hLineColor: () => C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? '#F3F4F6' : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 6,
      paddingRight: () => 6,
    };

    const encTH = (t: string, al: 'left' | 'center' | 'right' = 'left'): TableCell =>
      ({ text: t, fontSize: 8, bold: true, color: 'white', fillColor: C.azul, alignment: al });

    const headerColumns: unknown[] = [];
    if (logoB64) {
      headerColumns.push({
        image: logoB64,
        width: 44,
        fit: [44, 44],
        margin: [0, 0, 10, 0],
      });
    }

    headerColumns.push({
      stack: [
        { text: 'COOPERATIVA DE SERVICIOS ESPECIALES PRIMERO DE MAYO LTDA.', fontSize: 11, bold: true, color: C.azul },
        { text: 'REPORTE DE CUENTAS PENDIENTES — RESUMEN DE DEUDAS', fontSize: 13, bold: true, color: C.negro, margin: [0, 2, 0, 2] },
        { text: `Tipo: ${d.filtro_tipo}   ·   Filtro: ${d.filtro_estado}   ·   Emisión: ${d.generado_en}`, fontSize: 8, color: C.grisTxt },
      ],
    });

    const bodyTabla: TableCell[][] = [
      [
        encTH('Tipo', 'center'),
        encTH('Identificación', 'center'),
        encTH('Persona / Razón Social', 'left'),
        encTH('Puesto / Ref', 'center'),
        encTH('Pendientes', 'center'),
        encTH('Total Deuda', 'right'),
      ],
    ];

    if (d.personas.length > 0) {
      for (const p of d.personas) {
        bodyTabla.push([
          { text: p.tipo, fontSize: 8, alignment: 'center', color: p.tipo === 'Socio' ? C.azul : C.amber, bold: true },
          { text: p.identificacion || '—', fontSize: 8, alignment: 'center' },
          { text: p.nombre, fontSize: 8, bold: true },
          { text: p.puesto || '—', fontSize: 8, alignment: 'center' },
          { text: `${p.cant_pendientes}`, fontSize: 8, alignment: 'center' },
          {
            text: p.total_pendiente > 0 ? `S/ ${p.total_pendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : 'S/ 0.00',
            fontSize: 8,
            alignment: 'right',
            bold: p.total_pendiente > 0,
            color: p.total_pendiente > 0 ? '#B91C1C' : C.grisTxt,
          },
        ]);
      }

      // Fila total consolidado
      bodyTabla.push([
        { text: 'TOTAL GENERAL CONSOLIDADO', colSpan: 5, alignment: 'right', fontSize: 8.5, bold: true, fillColor: '#F3F4F6' },
        {}, {}, {}, {},
        {
          text: `S/ ${d.total_pendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          fontSize: 9,
          bold: true,
          alignment: 'right',
          color: '#B91C1C',
          fillColor: '#F3F4F6',
        },
      ]);
    } else {
      bodyTabla.push([
        {
          text: 'No se encontraron personas con los filtros seleccionados.',
          colSpan: 6,
          alignment: 'center',
          fontSize: 8.5,
          color: C.grisTxt,
          italics: true,
          margin: [0, 10, 0, 10],
        },
        {}, {}, {}, {}, {},
      ]);
    }

    return {
      pageSize: 'A4',
      pageOrientation: 'landscape',
      pageMargins: [35, 30, 35, 40],
      defaultStyle: { font: 'Roboto', fontSize: 8.5, lineHeight: 1.25 },

      content: [
        { columns: headerColumns, margin: [0, 0, 0, 8] },
        {
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: 772, y2: 0, lineWidth: 1.5, lineColor: C.azulClaro }],
          margin: [0, 0, 0, 10],
        },
        // Bloque de KPIs
        {
          table: {
            widths: d.filtro_tipo === 'Socios' || d.filtro_tipo === 'Inquilinos'
              ? ['34%', '33%', '33%']
              : ['25%', '25%', '25%', '25%'],
            body: d.filtro_tipo === 'Socios'
              ? [
                  [
                    { text: 'SOCIOS CON DEUDA', fontSize: 7.5, bold: true, color: C.azul, alignment: 'center' },
                    { text: 'DEUDA DE SOCIOS', fontSize: 7.5, bold: true, color: C.azul, alignment: 'center' },
                    { text: 'TOTAL PENDIENTE', fontSize: 7.5, bold: true, color: '#B91C1C', alignment: 'center' },
                  ],
                  [
                    { text: `${d.personas_con_deuda} de ${d.total_personas} socios`, fontSize: 10.5, bold: true, color: C.negro, alignment: 'center' },
                    { text: `S/ ${d.deuda_socios.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: C.azul, alignment: 'center' },
                    { text: `S/ ${d.total_pendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: '#B91C1C', alignment: 'center' },
                  ],
                ]
              : d.filtro_tipo === 'Inquilinos'
              ? [
                  [
                    { text: 'INQUILINOS CON DEUDA', fontSize: 7.5, bold: true, color: C.amber, alignment: 'center' },
                    { text: 'DEUDA DE INQUILINOS', fontSize: 7.5, bold: true, color: C.amber, alignment: 'center' },
                    { text: 'TOTAL PENDIENTE', fontSize: 7.5, bold: true, color: '#B91C1C', alignment: 'center' },
                  ],
                  [
                    { text: `${d.personas_con_deuda} de ${d.total_personas} inquilinos`, fontSize: 10.5, bold: true, color: C.negro, alignment: 'center' },
                    { text: `S/ ${d.deuda_inquilinos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: C.amber, alignment: 'center' },
                    { text: `S/ ${d.total_pendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: '#B91C1C', alignment: 'center' },
                  ],
                ]
              : [
                  [
                    { text: 'PERSONAS CON DEUDA', fontSize: 7.5, bold: true, color: C.grisTxt, alignment: 'center' },
                    { text: 'DEUDA DE SOCIOS', fontSize: 7.5, bold: true, color: C.azul, alignment: 'center' },
                    { text: 'DEUDA DE INQUILINOS', fontSize: 7.5, bold: true, color: C.amber, alignment: 'center' },
                    { text: 'TOTAL PENDIENTE', fontSize: 7.5, bold: true, color: '#B91C1C', alignment: 'center' },
                  ],
                  [
                    { text: `${d.personas_con_deuda} de ${d.total_personas}`, fontSize: 10.5, bold: true, color: C.negro, alignment: 'center' },
                    { text: `S/ ${d.deuda_socios.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: C.azul, alignment: 'center' },
                    { text: `S/ ${d.deuda_inquilinos.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: C.amber, alignment: 'center' },
                    { text: `S/ ${d.total_pendiente.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 10.5, bold: true, color: '#B91C1C', alignment: 'center' },
                  ],
                ],
          },
          layout: layoutResumen,
          margin: [0, 0, 0, 12],
        },
        // Tabla de personas
        {
          table: {
            headerRows: 1,
            widths: ['10%', '13%', '38%', '13%', '11%', '15%'],
            body: bodyTabla,
          },
          layout: layoutBordes,
        },
      ],

      footer: (currentPage: number, pageCount: number) => ({
        stack: [
          { canvas: [{ type: 'line', x1: 35, y1: 0, x2: 807, y2: 0, lineWidth: 0.5, lineColor: C.grisBorde }] },
          {
            columns: [
              { text: 'Reporte de Cuentas Pendientes — Cooperativa Primero de Mayo', fontSize: 7, color: '#9CA3AF', margin: [35, 4, 0, 0] },
              { text: `Página ${currentPage} de ${pageCount}`, fontSize: 7, color: '#9CA3AF', alignment: 'right', margin: [0, 4, 35, 0] },
            ],
          },
        ],
      }),
    } as unknown as DocDefinition;
  }

  // -------------------------------------------------------------------------
  // Reporte de Estado de Cuenta Individual
  // -------------------------------------------------------------------------

  /** Genera el estado de cuenta individual en PDF y lo descarga. */
  async descargarPdfEstadoCuentaIndividual(datos: EstadoCuentaIndividualPdfDatos): Promise<void> {
    const [pm, logoB64] = await Promise.all([
      this.cargarModulo(),
      this.fetchImageAsBase64('/images/logo/logo2.png'),
    ]);
    const cleanNombre = datos.nombre.replace(/[^a-zA-Z0-9-]/g, '_').slice(0, 25);
    const filename = `estado-cuenta-${datos.tipo_persona.toLowerCase()}-${cleanNombre}-${datos.sub_vista}.pdf`;
    await pm.createPdf(this.construirDocumentoEstadoCuentaIndividual(datos, logoB64)).download(filename);
  }

  private construirDocumentoEstadoCuentaIndividual(d: EstadoCuentaIndividualPdfDatos, logoB64: string | null): DocDefinition {
    const layoutBordes: CustomTableLayout = {
      hLineWidth: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? 1.5 : 0.5,
      vLineWidth: () => 0.5,
      hLineColor: (i, node: { table: { body: unknown[] } }) =>
        i === 0 || i === node.table.body.length ? C.azul : C.grisBorde,
      vLineColor: () => C.grisBorde,
      fillColor: (row) => (row === 0 ? null : row % 2 === 0 ? C.fondoFila : null),
      paddingTop: () => 4,
      paddingBottom: () => 4,
      paddingLeft: () => 5,
      paddingRight: () => 5,
    };

    const encTH = (t: string, al: 'left' | 'center' | 'right' = 'left'): TableCell =>
      ({ text: t, fontSize: 8, bold: true, color: 'white', fillColor: C.azul, alignment: al });

    const headerColumns: unknown[] = [];
    if (logoB64) {
      headerColumns.push({
        image: logoB64,
        width: 44,
        fit: [44, 44],
        margin: [0, 0, 10, 0],
      });
    }

    const subVistaTitulo =
      d.sub_vista === 'pendientes' ? 'DEUDAS PENDIENTES' :
      d.sub_vista === 'pagos' ? 'HISTORIAL DE PAGOS' : 'ESTADO COMPLETO DE CUENTA';

    headerColumns.push({
      stack: [
        { text: 'COOPERATIVA DE SERVICIOS ESPECIALES PRIMERO DE MAYO LTDA.', fontSize: 10, bold: true, color: C.azul },
        { text: `ESTADO DE CUENTA — ${subVistaTitulo}`, fontSize: 12, bold: true, color: C.negro, margin: [0, 2, 0, 2] },
        { text: `Período: ${d.periodo_label}   ·   Fecha de Emisión: ${d.generado_en}`, fontSize: 8, color: C.grisTxt },
      ],
    });

    // Ficha Persona + Saldo
    const stackDerecha: TableCell[] = [
      { text: 'SALDO PENDIENTE ACTUAL', fontSize: 7.5, bold: true, color: '#B91C1C', alignment: 'right' },
      { text: `S/ ${d.saldo_pendiente_actual.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, fontSize: 13, bold: true, color: '#B91C1C', alignment: 'right' },
    ];
    if (d.saldo_a_favor && d.saldo_a_favor > 0) {
      stackDerecha.push({ text: `Saldo a favor: S/ ${d.saldo_a_favor.toFixed(2)}`, fontSize: 7.5, color: C.verde, alignment: 'right' });
    }

    const infoPersonaTabla: TableCell[][] = [
      [
        {
          stack: [
            { text: `${d.tipo_persona.toUpperCase()}: ${d.nombre}`, fontSize: 9.5, bold: true, color: C.negro },
            { text: `Documento / DNI: ${d.dni || '—'}    ·    Puesto / Referencia: ${d.puesto || '—'}`, fontSize: 8, color: C.grisTxt, margin: [0, 2, 0, 0] },
          ],
          border: [false, false, false, false],
        },
        {
          stack: stackDerecha,
          border: [false, false, false, false],
        } as unknown as TableCell,
      ],
    ];

    // Construcción de la tabla según sub_vista
    let bodyTabla: TableCell[][] = [];
    let tableWidths: (string | number)[] = [];

    if (d.sub_vista === 'pendientes') {
      tableWidths = ['16%', '34%', '14%', '12%', '12%', '12%'];
      bodyTabla.push([
        encTH('Período', 'center'),
        encTH('Concepto / Cargo', 'left'),
        encTH('Puesto / Ref', 'center'),
        encTH('Importe', 'right'),
        encTH('Ya Pagado', 'right'),
        encTH('Saldo Pend.', 'right'),
      ]);

      const filas = d.filas_pendientes ?? [];
      if (filas.length > 0) {
        for (const f of filas) {
          bodyTabla.push([
            { text: f.periodo, fontSize: 8, alignment: 'center' },
            { text: f.concepto, fontSize: 8, bold: true },
            { text: f.puesto || '—', fontSize: 8, alignment: 'center' },
            { text: `S/ ${f.monto_original.toFixed(2)}`, fontSize: 8, alignment: 'right' },
            { text: f.ya_pagado > 0 ? `S/ ${f.ya_pagado.toFixed(2)}` : '—', fontSize: 8, alignment: 'right', color: f.ya_pagado > 0 ? C.verde : C.grisTxt },
            { text: `S/ ${f.saldo_pendiente.toFixed(2)}`, fontSize: 8, alignment: 'right', bold: true, color: '#B91C1C' },
          ]);
        }
        bodyTabla.push([
          { text: 'TOTAL DEUDA PENDIENTE', colSpan: 5, alignment: 'right', fontSize: 8.5, bold: true, fillColor: '#F3F4F6' },
          {}, {}, {}, {},
          { text: `S/ ${d.saldo_pendiente_actual.toFixed(2)}`, fontSize: 9, bold: true, alignment: 'right', color: '#B91C1C', fillColor: '#F3F4F6' },
        ]);
      } else {
        bodyTabla.push([
          { text: 'No se encontraron obligaciones pendientes.', colSpan: 6, alignment: 'center', fontSize: 8.5, color: C.grisTxt, italics: true, margin: [0, 8, 0, 8] },
          {}, {}, {}, {}, {},
        ]);
      }
    } else if (d.sub_vista === 'pagos') {
      tableWidths = ['14%', '17%', '13%', '30%', '12%', '14%'];
      bodyTabla.push([
        encTH('Fecha', 'center'),
        encTH('N.º Transacción', 'left'),
        encTH('Método', 'center'),
        encTH('Conceptos Cubiertos', 'left'),
        encTH('Comprobante', 'center'),
        encTH('Monto', 'right'),
      ]);

      const filas = d.filas_pagos ?? [];
      if (filas.length > 0) {
        for (const f of filas) {
          bodyTabla.push([
            { text: f.fecha, fontSize: 8, alignment: 'center' },
            { text: f.codigo_transaccion, fontSize: 8, bold: true },
            { text: f.metodo_pago, fontSize: 8, alignment: 'center' },
            { text: f.conceptos || '—', fontSize: 8 },
            { text: f.comprobante || '—', fontSize: 8, alignment: 'center' },
            { text: `S/ ${f.monto.toFixed(2)}`, fontSize: 8, alignment: 'right', bold: true, color: C.verde },
          ]);
        }
        bodyTabla.push([
          { text: 'TOTAL PAGOS DEL PERÍODO', colSpan: 5, alignment: 'right', fontSize: 8.5, bold: true, fillColor: '#F3F4F6' },
          {}, {}, {}, {},
          { text: `S/ ${(d.total_pagos_periodo ?? 0).toFixed(2)}`, fontSize: 9, bold: true, alignment: 'right', color: C.verde, fillColor: '#F3F4F6' },
        ]);
      } else {
        bodyTabla.push([
          { text: 'No se encontraron pagos para el período seleccionado.', colSpan: 6, alignment: 'center', fontSize: 8.5, color: C.grisTxt, italics: true, margin: [0, 8, 0, 8] },
          {}, {}, {}, {}, {},
        ]);
      }
    } else {
      // completo
      tableWidths = ['13%', '11%', '13%', '31%', '12%', '10%', '10%'];
      bodyTabla.push([
        encTH('Fecha', 'center'),
        encTH('Tipo', 'center'),
        encTH('Período', 'center'),
        encTH('Concepto / Detalle', 'left'),
        encTH('Doc / Ref', 'center'),
        encTH('Cargo', 'right'),
        encTH('Pago', 'right'),
      ]);

      const filas = d.filas_completo ?? [];
      if (filas.length > 0) {
        for (const f of filas) {
          bodyTabla.push([
            { text: f.fecha, fontSize: 8, alignment: 'center' },
            { text: f.tipo, fontSize: 8, alignment: 'center', bold: true, color: f.tipo === 'Cargo' ? '#B91C1C' : C.verde },
            { text: f.periodo || '—', fontSize: 8, alignment: 'center' },
            { text: f.concepto, fontSize: 8 },
            { text: f.comprobante || '—', fontSize: 8, alignment: 'center' },
            { text: f.cargo > 0 ? `S/ ${f.cargo.toFixed(2)}` : '—', fontSize: 8, alignment: 'right', color: f.cargo > 0 ? '#B91C1C' : C.grisTxt },
            { text: f.pago > 0 ? `S/ ${f.pago.toFixed(2)}` : '—', fontSize: 8, alignment: 'right', color: f.pago > 0 ? C.verde : C.grisTxt },
          ]);
        }
        bodyTabla.push([
          { text: 'TOTALES DEL PERÍODO', colSpan: 5, alignment: 'right', fontSize: 8.5, bold: true, fillColor: '#F3F4F6' },
          {}, {}, {}, {},
          { text: `S/ ${(d.total_cargos_periodo ?? 0).toFixed(2)}`, fontSize: 8.5, bold: true, alignment: 'right', color: '#B91C1C', fillColor: '#F3F4F6' },
          { text: `S/ ${(d.total_pagos_periodo ?? 0).toFixed(2)}`, fontSize: 8.5, bold: true, alignment: 'right', color: C.verde, fillColor: '#F3F4F6' },
        ]);
      } else {
        bodyTabla.push([
          { text: 'No se encontraron movimientos para el período seleccionado.', colSpan: 7, alignment: 'center', fontSize: 8.5, color: C.grisTxt, italics: true, margin: [0, 8, 0, 8] },
          {}, {}, {}, {}, {}, {},
        ]);
      }
    }

    return {
      pageSize: 'A4',
      pageOrientation: 'portrait',
      pageMargins: [40, 35, 40, 45],
      defaultStyle: { font: 'Roboto', fontSize: 8.5, lineHeight: 1.25 },

      content: [
        { columns: headerColumns, margin: [0, 0, 0, 8] },
        {
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: 515, y2: 0, lineWidth: 1.5, lineColor: C.azulClaro }],
          margin: [0, 0, 0, 10],
        },
        // Tarjeta Persona
        {
          table: {
            widths: ['60%', '40%'],
            body: infoPersonaTabla,
          },
          layout: {
            hLineWidth: () => 1,
            vLineWidth: () => 1,
            hLineColor: () => C.grisBorde,
            vLineColor: () => C.grisBorde,
            fillColor: () => '#F9FAFB',
            paddingTop: () => 8,
            paddingBottom: () => 8,
            paddingLeft: () => 10,
            paddingRight: () => 10,
          },
          margin: [0, 0, 0, 14],
        },
        // Tabla de Datos
        {
          table: {
            headerRows: 1,
            widths: tableWidths,
            body: bodyTabla,
          },
          layout: layoutBordes,
        },
      ],

      footer: (currentPage: number, pageCount: number) => ({
        stack: [
          { canvas: [{ type: 'line', x1: 40, y1: 0, x2: 555, y2: 0, lineWidth: 0.5, lineColor: C.grisBorde }] },
          {
            columns: [
              { text: 'Cooperativa de Servicios Especiales Primero de Mayo Ltda. — Estado de Cuenta', fontSize: 7, color: '#9CA3AF', margin: [40, 4, 0, 0] },
              { text: `Página ${currentPage} de ${pageCount}`, fontSize: 7, color: '#9CA3AF', alignment: 'right', margin: [0, 4, 40, 0] },
            ],
          },
        ],
      }),
    } as unknown as DocDefinition;
  }

  // -------------------------------------------------------------------------
  // Carga lazy de pdfmake + fonts (solo la primera vez)
  // -------------------------------------------------------------------------
  private async cargarModulo() {
    const [pmNs, vfsNs] = await Promise.all([
      import('pdfmake/build/pdfmake'),
      import('pdfmake/build/vfs_fonts'),
    ]);

    // Angular/esbuild envuelve módulos CJS/UMD en un namespace ESM.
    // Las funciones exportadas llegan en `.default` en el browser,
    // pero directamente en el namespace en entornos Node.js/SSR.
    // Detectamos cuál aplica con una comprobación de runtime.
    type PmType = typeof pmNs;
    const pm: PmType = typeof pmNs.createPdf === 'function'
      ? pmNs
      : (pmNs as unknown as { default: PmType }).default;

    if (!this.fontsRegistered) {
      // vfs_fonts también es CJS; misma estrategia de interop.
      const vfsDefault = (vfsNs as unknown as { default: VirtualFs }).default;
      const vfs = (vfsDefault ?? vfsNs) as VirtualFs;

      pm.addVirtualFileSystem(vfs);
      pm.addFonts(FUENTES);
      this.fontsRegistered = true;
    }

    return pm;
  }

  // -------------------------------------------------------------------------
  // Construcción del documento PDF (A4 o Ticket 80 mm)
  // -------------------------------------------------------------------------
  construirDocumento(
    d: ReciboDatos,
    cfg: ConfiguracionRecibos,
    logoB64: string | null,
    formatoSeleccionado?: FormatoImpresion,
  ): DocDefinition {
    const formatoEfectivo = formatoSeleccionado ?? cfg.formato_impresion ?? 'A4';
    if (formatoEfectivo === 'TICKET_80MM') {
      return this.construirDocumentoTicket(d, cfg, logoB64);
    }
    return this.construirDocumentoA4(d, cfg, logoB64);
  }

  // ── PLANTILLA 1: HOJA A4 INSTITUCIONAL PULIDA ─────────────────────────────
  private construirDocumentoA4(
    d: ReciboDatos,
    cfg: ConfiguracionRecibos,
    logoB64: string | null,
  ): DocDefinition {
    const R = coloresRecibo(cfg.color_principal);
    const margins: [number, number, number, number] = [48, 40, 48, 55];
    const lineaAncho = 499.28; // 595.28 - 48 - 48

    // Layouts
    const layoutSimple: CustomTableLayout = {
      hLineWidth: (i) => (i === 0 ? 1 : 0.5),
      vLineWidth: () => 0.5,
      hLineColor: () => R.grisBorde,
      vLineColor: () => R.grisBorde,
      fillColor: (row) => (row % 2 === 0 ? R.fondoVerde : null),
      paddingTop:    () => 4,
      paddingBottom: () => 4,
      paddingLeft:   () => 8,
      paddingRight:  () => 8,
    };

    const totalFilas = d.detalle.length + 2;
    const layoutDetalle: CustomTableLayout = {
      hLineWidth: (i) => (i === 0 || i === 1 || i === totalFilas ? 1.5 : 0.5),
      vLineWidth: () => 0.5,
      hLineColor: (i) => (i === 0 || i === totalFilas ? R.primario : R.grisBorde),
      vLineColor: () => R.grisBorde,
      fillColor: (row) => (row === 0 ? null : row % 2 === 0 ? R.fondoVerde : null),
      paddingTop:    () => 4.5,
      paddingBottom: () => 4.5,
      paddingLeft:   () => 8,
      paddingRight:  () => 8,
    };

    // Encabezado
    const stackEncabezado: DocDefinition[] = [];
    if (logoB64) {
      stackEncabezado.push(
        { image: logoB64, width: 58, alignment: 'center', margin: [0, 0, 0, 4] } as unknown as DocDefinition,
      );
    }
    stackEncabezado.push(
      { text: cfg.nombre_institucion, fontSize: 13, bold: true, color: R.primario, alignment: 'center' } as unknown as DocDefinition,
      { text: cfg.subtitulo, fontSize: 8.5, color: R.grisTxt, alignment: 'center', margin: [0, 2, 0, 0] } as unknown as DocDefinition,
    );

    // Cálculos de montos y modalidades
    const sumaAplicada = Math.round(d.detalle.reduce((s, l) => s + Number(l.aplicado ?? 0), 0) * 100) / 100;
    const montoRecibido = d.monto_recibido !== undefined ? Number(d.monto_recibido) : Number(d.total_pagado);
    const saldoUtilizado = d.saldo_utilizado !== undefined
      ? Number(d.saldo_utilizado)
      : Math.max(0, Math.round((sumaAplicada - montoRecibido) * 100) / 100);
    const esSoloSaldoFavor = montoRecibido === 0 && saldoUtilizado > 0;
    const esMixto = montoRecibido > 0 && saldoUtilizado > 0;
    const totalMostrar = sumaAplicada > 0 && (esSoloSaldoFavor || esMixto) ? sumaAplicada : d.total_pagado;

    let metodoPagoBase: string = d.metodo_pago;
    if (esSoloSaldoFavor) {
      metodoPagoBase = 'Aplicación de saldo a favor (S/ 0.00 en efectivo)';
    } else if (esMixto) {
      metodoPagoBase = `${d.metodo_pago} (S/ ${montoRecibido.toFixed(2)}) + Saldo a favor (S/ ${saldoUtilizado.toFixed(2)})`;
    }

    // Filas del pagador
    const filasPagador = [
      [etqR('Nombre completo', R), valR(d.nombre_pagador, R)],
      [etqR('DNI', R), valR(d.dni_pagador, R)],
      [etqR('Condición', R), valR(d.tipo_pagador, R)],
      ...(d.numero_socio ? [[etqR('N° de Socio', R), valR(String(d.numero_socio), R)]] : []),
      [etqR('Puesto / Espacio', R), valR(d.codigo_puesto, R)],
      [etqR('Método de pago', R), valR(
        d.comprobante ? `${metodoPagoBase}  —  Ref: ${d.comprobante}` : metodoPagoBase, R,
      )],
      ...(d.observacion ? [[etqR('Observaciones', R), valR(d.observacion, R)]] : []),
    ];

    // Detalle FIFO
    const filasDetalle = d.detalle.map(linea => [
      { text: linea.concepto,                  fontSize: 8.5, color: R.grisOsc },
      { text: linea.periodo,                   fontSize: 8.5, color: R.grisOsc, alignment: 'center' as const },
      { text: linea.saldo_original.toFixed(2), fontSize: 8.5, color: R.grisOsc, alignment: 'right'  as const },
      { text: linea.aplicado.toFixed(2),       fontSize: 8.5, bold: true, color: R.negro, alignment: 'right' as const },
      {
        text: linea.cubierto_completo ? 'CANCELADO' : 'PARCIAL',
        fontSize: 7.5, bold: true, alignment: 'center' as const,
        color: linea.cubierto_completo ? R.primario : R.dorado,
      },
    ]);

    const filaTotalDetalle = [
      { text: esSoloSaldoFavor ? 'TOTAL APLICADO' : 'TOTAL COBRADO', fontSize: 9.5, bold: true, color: R.primario, colSpan: 3, alignment: 'right' as const },
      {}, {},
      { text: totalMostrar.toFixed(2), fontSize: 12, bold: true, color: R.acento, alignment: 'right' as const },
      {},
    ];

    const notasPie: string[] = [];
    if (esSoloSaldoFavor) {
      notasPie.push(`Importe de este recibo cubierto al 100% con saldo a favor acumulado (S/ ${saldoUtilizado.toFixed(2)}). Nuevo ingreso en caja: S/ 0.00.`);
    } else if (esMixto) {
      notasPie.push(`Desglose del pago: ${d.metodo_pago} recibido S/ ${montoRecibido.toFixed(2)} + Saldo a favor aplicado S/ ${saldoUtilizado.toFixed(2)}.`);
    }
    if (d.saldo_a_favor !== undefined && d.saldo_a_favor > 0) {
      notasPie.push(
        d.esCopia
          ? `Excedente generado en emisión: S/ ${d.saldo_a_favor.toFixed(2)}.`
          : `Saldo a favor restante del pagador: S/ ${d.saldo_a_favor.toFixed(2)}.`
      );
    }
    if (d.advertenciaHistorica) {
      notasPie.push(d.advertenciaHistorica);
    }
    const bloquesSaldoFavor = notasPie.length > 0
      ? [{ text: notasPie.join('  ·  '), fontSize: 8, italics: true, color: R.primario, margin: [0, 0, 0, 16] as [number, number, number, number] }]
      : [];

    function encTH_A4(text: string, al: 'left' | 'center' | 'right' = 'left'): TableCell {
      return { text, fontSize: 8, bold: true, color: 'white', fillColor: R.acento, alignment: al };
    }

    return {
      pageSize: 'A4',
      pageMargins: margins,
      defaultStyle: { font: 'Roboto', fontSize: 9.5, lineHeight: 1.3 },

      content: [
        // Encabezado
        { alignment: 'center', stack: stackEncabezado },

        // Doble línea corporativa
        {
          canvas: [
            { type: 'line', x1: 0, y1: 3,   x2: lineaAncho, y2: 3,   lineWidth: 2.5, lineColor: R.primario },
            { type: 'line', x1: 0, y1: 8.5, x2: lineaAncho, y2: 8.5, lineWidth: 1.2, lineColor: R.bordeOro },
          ],
          margin: [0, 8, 0, 10],
        },

        // Banner de título
        {
          table: {
            widths: ['*'],
            body: [[{
              text: 'R E C I B O   D E   P A G O',
              fontSize: 14, bold: true, alignment: 'center',
              color: 'white', fillColor: R.primario,
              margin: [0, 7, 0, 7],
            }]],
          },
          layout: {
            hLineWidth: () => 2, vLineWidth: () => 2,
            hLineColor: () => R.bordeOro, vLineColor: () => R.bordeOro,
          },
          margin: [70, 0, 70, 10],
        },

        // Código de transacción / identificador documental
        {
          alignment: 'center',
          stack: [
            { text: d.numero_documento || d.codigo_transaccion, fontSize: 14, bold: true, color: R.primario },
            ...(d.numero_documento
              ? [{ text: `Ref. interna: ${d.codigo_transaccion}`, fontSize: 7.5, color: R.grisTxt, margin: [0, 1, 0, 0] }]
              : []),
            { text: formatFechaLarga(d.fecha_pago), fontSize: 8.5, color: R.grisTxt, margin: [0, 2, 0, 0] },
            ...((d.versionRectificada && d.versionRectificada > 1)
              ? [{ text: `VERSIÓN RECTIFICADA v${d.versionRectificada}${d.referenciaOriginal ? ' · Ref. ' + d.referenciaOriginal : ''}`, fontSize: 8, bold: true, color: '#B45309', margin: [0, 3, 0, 0] }]
              : []),
            ...(d.esCopia
              ? [{ text: 'COPIA / REIMPRESIÓN', fontSize: 8, bold: true, color: '#4B5563', margin: [0, 2, 0, 0] }]
              : []),
          ],
          margin: [0, 0, 0, 12],
        },

        // Datos del pagador
        { text: 'DATOS DEL PAGADOR', fontSize: 9.5, bold: true, decoration: 'underline', color: R.primario, margin: [0, 0, 0, 5] },
        {
          table: { widths: ['32%', '68%'], body: filasPagador },
          layout: layoutSimple,
          margin: [0, 0, 0, 16],
        },

        // Detalle de cobros
        { text: 'DETALLE DE COBROS APLICADOS', fontSize: 9.5, bold: true, decoration: 'underline', color: R.primario, margin: [0, 0, 0, 5] },
        {
          table: {
            headerRows: 1,
            widths: ['*', '14%', '15%', '15%', '14%'],
            body: [
              [
                encTH_A4('Concepto', 'left'),
                encTH_A4('Período', 'center'),
                encTH_A4('Deuda S/', 'right'),
                encTH_A4('Abonado S/', 'right'),
                encTH_A4('Estado', 'center'),
              ],
              ...filasDetalle,
              filaTotalDetalle,
            ],
          },
          layout: layoutDetalle,
          margin: [0, 0, 0, notasPie.length > 0 ? 8 : 18],
        },

        ...bloquesSaldoFavor,

        // Firma y Sello PAGADO (vectorial nítido sin glifos faltantes)
        {
          columns: [
            {
              width: '55%',
              stack: [
                { text: ' ', margin: [0, 8, 0, 0] },
                { canvas: [{ type: 'line', x1: 0, y1: 0, x2: 190, y2: 0, lineWidth: 0.75, lineColor: '#9CA3AF', dash: { length: 4 } }] },
                { text: 'Firma / Sello del cajero responsable', fontSize: 7.5, color: '#9CA3AF', margin: [0, 3, 0, 0] },
                { text: d.cajero, fontSize: 8.5, bold: true, color: R.grisOsc, margin: [0, 2, 0, 0] },
              ],
            },
            {
              width: '45%',
              alignment: 'center',
              stack: [{
                table: {
                  widths: ['*'],
                  body: [[{
                    stack: [
                      {
                        canvas: [
                          {
                            type: 'polyline',
                            points: [{ x: 5, y: 13 }, { x: 12, y: 20 }, { x: 25, y: 4 }],
                            lineWidth: 3,
                            lineColor: R.primario,
                          }
                        ],
                        alignment: 'center',
                        width: 30,
                        margin: [0, 0, 0, 2],
                      },
                      { text: 'P  A  G  A  D  O', fontSize: 13, bold: true, color: R.primario, alignment: 'center' },
                      { text: 'MERCADO COOPERATIVO 1° DE MAYO', fontSize: 6.5, color: R.grisTxt, alignment: 'center', margin: [0, 2, 0, 0] },
                    ],
                    margin: [10, 6, 10, 6],
                  }]],
                },
                layout: {
                  hLineWidth: () => 2.5, vLineWidth: () => 2.5,
                  hLineColor: () => R.bordeOro, vLineColor: () => R.bordeOro,
                },
                margin: [15, 0, 0, 0],
              }],
            },
          ],
        },
      ],

      // Footer dinámico con ancho alineado a la página A4
      footer: (currentPage: number, pageCount: number) => ({
        stack: [
          { canvas: [{ type: 'line', x1: margins[0], y1: 0, x2: 595.28 - margins[2], y2: 0, lineWidth: 0.5, lineColor: R.grisBorde }] },
          {
            text: cfg.mensaje_pie,
            fontSize: 7.5, color: '#9CA3AF', alignment: 'center',
            margin: [margins[0], 4, margins[2], 0],
          },
          {
            columns: [
              { text: cfg.nombre_institucion, fontSize: 7, color: '#9CA3AF', margin: [margins[0], 2, 0, 0] },
              { text: `Página ${currentPage} de ${pageCount}`, fontSize: 7, color: '#9CA3AF', alignment: 'right', margin: [0, 2, margins[2], 0] },
            ],
          },
        ],
      }),

    } as unknown as DocDefinition;
  }

  // ── PLANTILLA 2: TICKET TÉRMICO 80 MM (EPSON TM-T20IV / CONTINUO) ───────────
  private construirDocumentoTicket(
    d: ReciboDatos,
    cfg: ConfiguracionRecibos,
    logoB64: string | null,
  ): DocDefinition {
    // 80 mm ancho físico = 226.77 pt. Cabezal térmico Epson TM-T20IV = 72 mm (204.09 pt).
    // Para garantizar impresión sin cortes en "Tamaño real (100 %)", aplicamos margen lateral
    // seguro de 5.0 mm = 14.17 pt, resultando en un ancho útil de 70.0 mm = 198.43 pt.
    const printableWidth = 198.43;

    // Funciones fábrica para evitar mutaciones de objetos compartidos en pdfmake
    function lineaGuionesTicket(): DocDefinition {
      return {
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: printableWidth, y2: 0, lineWidth: 0.8, lineColor: '#000000', dash: { length: 3, space: 2 } }],
        margin: [0, 3, 0, 3] as [number, number, number, number],
      } as unknown as DocDefinition;
    }

    function lineaSolidaTicket(grosor = 1): DocDefinition {
      return {
        canvas: [{ type: 'line', x1: 0, y1: 0, x2: printableWidth, y2: 0, lineWidth: grosor, lineColor: '#000000' }],
        margin: [0, 3, 0, 3] as [number, number, number, number],
      } as unknown as DocDefinition;
    }

    // Cálculos financieros idénticos a A4
    const sumaAplicada = Math.round(d.detalle.reduce((s, l) => s + Number(l.aplicado ?? 0), 0) * 100) / 100;
    const montoRecibido = d.monto_recibido !== undefined ? Number(d.monto_recibido) : Number(d.total_pagado);
    const saldoUtilizado = d.saldo_utilizado !== undefined
      ? Number(d.saldo_utilizado)
      : Math.max(0, Math.round((sumaAplicada - montoRecibido) * 100) / 100);
    const esSoloSaldoFavor = montoRecibido === 0 && saldoUtilizado > 0;
    const esMixto = montoRecibido > 0 && saldoUtilizado > 0;
    const totalMostrar = sumaAplicada > 0 && (esSoloSaldoFavor || esMixto) ? sumaAplicada : d.total_pagado;

    let metodoPagoBase: string = d.metodo_pago;
    if (esSoloSaldoFavor) {
      metodoPagoBase = 'Aplicación 100% Saldo a favor';
    } else if (esMixto) {
      metodoPagoBase = `Mixto (${d.metodo_pago} + Saldo a favor)`;
    }

    // Encabezado térmico con logo oficial
    const stackEncabezado: DocDefinition[] = [];
    if (logoB64) {
      stackEncabezado.push(
        { image: logoB64, width: 44, alignment: 'center', margin: [0, 0, 0, 2] } as unknown as DocDefinition,
      );
    }
    stackEncabezado.push(
      { text: cfg.nombre_institucion, fontSize: 9, bold: true, alignment: 'center', color: '#000000' } as unknown as DocDefinition,
      { text: cfg.subtitulo, fontSize: 7, color: '#444444', alignment: 'center', margin: [0, 1, 0, 2] } as unknown as DocDefinition,
    );

    // Listado de conceptos en formato vertical adaptable sin desbordes
    const itemsStack: DocDefinition[] = [];
    d.detalle.forEach((it, idx) => {
      itemsStack.push({
        text: it.concepto,
        fontSize: 8,
        bold: true,
        color: '#000000',
      } as unknown as DocDefinition);
      itemsStack.push({
        columns: [
          { text: `${it.periodo}  ·  ${it.cubierto_completo ? '[CANCELADO]' : '[PARCIAL]'}`, width: '*', fontSize: 7, color: '#333333' },
          { text: `S/ ${it.aplicado.toFixed(2)}`, width: 'auto', fontSize: 8, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
      } as unknown as DocDefinition);
      if (it.saldo_original !== it.aplicado) {
        itemsStack.push({
          text: `Deuda original: S/ ${it.saldo_original.toFixed(2)}  ·  Abono: S/ ${it.aplicado.toFixed(2)}`,
          fontSize: 6.8,
          italics: true,
          color: '#555555',
        } as unknown as DocDefinition);
      }
      if (idx < d.detalle.length - 1) {
        itemsStack.push({
          canvas: [{ type: 'line', x1: 0, y1: 0, x2: printableWidth, y2: 0, lineWidth: 0.5, lineColor: '#CCCCCC', dash: { length: 2, space: 2 } }],
          margin: [0, 2, 0, 2] as [number, number, number, number],
        } as unknown as DocDefinition);
      }
    });

    // Desglose financiero
    const desgloses: DocDefinition[] = [];
    if (esSoloSaldoFavor) {
      desgloses.push({ text: '· Modalidad: Aplicación de saldo a favor', fontSize: 7.2, italics: true, color: '#000000' } as unknown as DocDefinition);
      desgloses.push({ text: `· Saldo a favor utilizado: S/ ${saldoUtilizado.toFixed(2)}`, fontSize: 7.2, color: '#000000' } as unknown as DocDefinition);
      desgloses.push({ text: '· Nuevo ingreso en caja: S/ 0.00', fontSize: 7.2, color: '#000000' } as unknown as DocDefinition);
    } else if (esMixto) {
      desgloses.push({ text: `· Dinero recibido (${d.metodo_pago}): S/ ${montoRecibido.toFixed(2)}`, fontSize: 7.2, color: '#000000' } as unknown as DocDefinition);
      desgloses.push({ text: `· Saldo a favor utilizado: S/ ${saldoUtilizado.toFixed(2)}`, fontSize: 7.2, color: '#000000' } as unknown as DocDefinition);
    } else {
      desgloses.push({ text: `· Importe recibido (${d.metodo_pago}): S/ ${montoRecibido.toFixed(2)}`, fontSize: 7.2, color: '#000000' } as unknown as DocDefinition);
    }
    if (d.saldo_a_favor !== undefined && d.saldo_a_favor > 0) {
      desgloses.push({
        text: d.esCopia
          ? `· Excedente generado en emisión: S/ ${d.saldo_a_favor.toFixed(2)}`
          : `· Saldo a favor restante: S/ ${d.saldo_a_favor.toFixed(2)}`,
        fontSize: 7.2,
        bold: true,
        color: '#000000',
      } as unknown as DocDefinition);
    }
    if (d.advertenciaHistorica) {
      desgloses.push({ text: `· ${d.advertenciaHistorica}`, fontSize: 6.5, italics: true, color: '#333333' } as unknown as DocDefinition);
    }

    const contentTicket: DocDefinition[] = [
      // Encabezado institucional con logo
      ...stackEncabezado,
      lineaGuionesTicket(),

      // Título y código
      { text: 'RECIBO DE PAGO', fontSize: 10, bold: true, alignment: 'center', color: '#000000' } as unknown as DocDefinition,
      { text: d.numero_documento || d.codigo_transaccion, fontSize: 9, bold: true, alignment: 'center', margin: [0, 1, 0, d.numero_documento ? 0 : 2], color: '#000000' } as unknown as DocDefinition,
      ...(d.numero_documento
        ? [{ text: `Ref. interna: ${d.codigo_transaccion}`, fontSize: 6.5, alignment: 'center', margin: [0, 0, 0, 2], color: '#444444' } as unknown as DocDefinition]
        : []),
      ...((d.versionRectificada && d.versionRectificada > 1)
        ? [{ text: `RECTIFICADO v${d.versionRectificada}${d.referenciaOriginal ? ' (' + d.referenciaOriginal + ')' : ''}`, fontSize: 7.5, bold: true, alignment: 'center', margin: [0, 0, 0, 1], color: '#000000' } as unknown as DocDefinition]
        : []),
      ...(d.esCopia
        ? [{ text: 'COPIA / REIMPRESIÓN', fontSize: 7.5, bold: true, alignment: 'center', margin: [0, 0, 0, 2], color: '#000000' } as unknown as DocDefinition]
        : []),
      lineaSolidaTicket(0.8),

      // Datos de la operación (ancho de etiqueta ajustado a 50 pt para dar 148.43 pt al valor)
      {
        columns: [
          { text: 'Fecha / Hora:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: formatFechaTicket(d.fecha_pago), width: '*', fontSize: 7.5, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition,
      {
        columns: [
          { text: 'Pagador:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.nombre_pagador, width: '*', fontSize: 7.5, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition,
      {
        columns: [
          { text: 'DNI:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.dni_pagador, width: '*', fontSize: 7.5, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition,
      ...(d.numero_socio ? [{
        columns: [
          { text: 'N° de Socio:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: String(d.numero_socio), width: '*', fontSize: 7.5, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition] : []),
      {
        columns: [
          { text: 'Puesto / Espacio:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.codigo_puesto, width: '*', fontSize: 7.5, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition,
      {
        columns: [
          { text: 'Condición:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.tipo_pagador, width: '*', fontSize: 7.5, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition,
      {
        columns: [
          { text: 'Método de pago:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: metodoPagoBase, width: '*', fontSize: 7.5, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition,
      ...(d.comprobante ? [{
        columns: [
          { text: 'N° Operación:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.comprobante, width: '*', fontSize: 7.5, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition] : []),
      ...(d.observacion ? [{
        columns: [
          { text: 'Observación:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.observacion, width: '*', fontSize: 7.5, italics: true, alignment: 'right' as const, color: '#444444' },
        ],
        margin: [0, 0.5, 0, 0.5] as [number, number, number, number],
      } as unknown as DocDefinition] : []),
      lineaGuionesTicket(),

      // Conceptos
      { text: 'DETALLE DE COBROS', fontSize: 7.5, bold: true, margin: [0, 1, 0, 2], color: '#000000' } as unknown as DocDefinition,
      { stack: itemsStack } as unknown as DocDefinition,
      lineaSolidaTicket(1.0),

      // Totales
      {
        columns: [
          { text: esSoloSaldoFavor ? 'TOTAL APLICADO:' : 'TOTAL COBRADO:', width: '*', fontSize: 9, bold: true, color: '#000000' },
          { text: `S/ ${totalMostrar.toFixed(2)}`, width: 'auto', fontSize: 11, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 2, 0, 2] as [number, number, number, number],
      } as unknown as DocDefinition,
      { stack: desgloses, margin: [0, 1, 0, 2] as [number, number, number, number] } as unknown as DocDefinition,
      lineaGuionesTicket(),

      // Cajero responsable
      {
        columns: [
          { text: 'Cajero:', width: 50, fontSize: 7.5, color: '#444444' },
          { text: d.cajero, width: '*', fontSize: 7.5, bold: true, alignment: 'right' as const, color: '#000000' },
        ],
        margin: [0, 1, 0, 2] as [number, number, number, number],
      } as unknown as DocDefinition,
    ];

    // Mensaje institucional si está configurado (sin línea horizontal que lo atraviese)
    if (cfg.mensaje_pie && cfg.mensaje_pie.trim()) {
      contentTicket.push(
        lineaGuionesTicket(),
        {
          text: cfg.mensaje_pie.trim(),
          fontSize: 7,
          italics: true,
          alignment: 'center' as const,
          color: '#333333',
          margin: [0, 1, 0, 2] as [number, number, number, number],
        } as unknown as DocDefinition
      );
    }

    return {
      pageSize: { width: 226.77, height: 'auto' },
      pageMargins: [14.17, 8, 14.17, 10],
      defaultStyle: { font: 'Roboto', fontSize: 7.5, lineHeight: 1.2 },
      content: contentTicket,
      // IMPORTANTE: NO incluir propiedad `footer` para evitar error Infinity en páginas con height 'auto'
    } as unknown as DocDefinition;
  }

  /** Construye la definición de documento pdfmake para A4 o Ticket 80mm (útil también para verificación de contenido). */
  async construirDefinicionRecibo(
    d: ReciboDatos,
    formato: FormatoImpresion,
    cfgOverride?: ConfiguracionRecibos,
  ): Promise<DocDefinition> {
    const cfg = cfgOverride ?? await this.configSvc.cargar();
    return this.construirDocumento(d, cfg, null, formato);
  }

  /**
   * Construye la definición PDF de una copia de recibo físico histórico (FIN-002B.1).
   * Mantiene obligatoriamente la leyenda y marca de agua:
   * "COPIA DE REGISTRO HISTÓRICO — NO ES RECIBO DIGITAL".
   * Nunca emite ni reutiliza correlativos RIB nuevos.
   */
  construirDefinicionCopiaHistorica(reg: RegistroHistorialUnificado): DocDefinition {
    const leyenda = 'COPIA DE REGISTRO HISTÓRICO — NO ES RECIBO DIGITAL';
    const atribucion = reg.codigo_puesto
      ? `Puesto ${reg.codigo_puesto}`
      : (reg.atribucion_estado === 'SIN_PUESTO' ? 'SIN_PUESTO' : (reg.atribucion_estado ?? '—'));

    const filasConceptos: TableCell[][] = [
      [
        encTH('Concepto'),
        encTH('Período', 'center'),
        encTH('Método', 'center'),
        encTH('Importe', 'right'),
      ],
      ...reg.conceptos.map((c) => {
        const periodo = c.periodo_anio && c.periodo_mes
          ? `${c.periodo_anio}/${String(c.periodo_mes).padStart(2, '0')}`
          : '—';
        return [
          { text: c.concepto, fontSize: 8.5, color: C.negro },
          { text: periodo, fontSize: 8.5, alignment: 'center' as const, color: C.grisOsc },
          { text: c.metodo_pago || reg.metodo_pago, fontSize: 8.5, alignment: 'center' as const, color: C.grisOsc },
          { text: `S/ ${Number(c.monto ?? 0).toFixed(2)}`, fontSize: 8.5, alignment: 'right' as const, bold: true, color: C.negro },
        ];
      }),
    ];

    if (reg.conceptos.length === 0) {
      filasConceptos.push([
        { text: 'Sin detalle de conceptos registrado', colSpan: 4, alignment: 'center' as const, fontSize: 8, italics: true, color: C.grisTxt },
        {}, {}, {},
      ]);
    }

    const notas: DocDefinition[] = [];
    if (reg.pago_erp_vinculado_codigo) {
      notas.push({
        text: `Vínculo ERP verificado: ${reg.pago_erp_vinculado_codigo} (no duplica ingreso financiero).`,
        fontSize: 8,
        color: '#0369A1',
        margin: [0, 6, 0, 0],
      } as unknown as DocDefinition);
    }
    if (reg.fuente_documento) {
      notas.push({
        text: `Fuente documental: ${reg.fuente_documento}`,
        fontSize: 8,
        color: C.grisTxt,
        margin: [0, 4, 0, 0],
      } as unknown as DocDefinition);
    }
    if (reg.observacion) {
      notas.push({
        text: `Observación: ${reg.observacion}`,
        fontSize: 8,
        color: C.grisOsc,
        margin: [0, 4, 0, 0],
      } as unknown as DocDefinition);
    }

    return {
      pageSize: 'A4',
      pageMargins: [40, 45, 40, 50],
      defaultStyle: { font: 'Roboto', fontSize: 9, lineHeight: 1.25 },
      watermark: {
        text: 'COPIA HISTÓRICA',
        color: '#D97706',
        opacity: 0.08,
        bold: true,
      },
      content: [
        {
          table: {
            widths: ['*'],
            body: [[{
              text: leyenda,
              fontSize: 9.5,
              bold: true,
              color: '#92400E',
              fillColor: '#FEF3C7',
              alignment: 'center' as const,
              margin: [6, 5, 6, 5],
            }]],
          },
          layout: {
            hLineWidth: () => 1,
            vLineWidth: () => 1,
            hLineColor: () => '#D97706',
            vLineColor: () => '#D97706',
          } as CustomTableLayout,
          margin: [0, 0, 0, 14],
        },
        {
          text: 'COOPERATIVA DE COMERCIANTES PRIMERO DE MAYO',
          fontSize: 11,
          bold: true,
          alignment: 'center' as const,
          color: C.negro,
        },
        {
          text: `Folio Físico Histórico: ${reg.documento_codigo}`,
          fontSize: 13,
          bold: true,
          alignment: 'center' as const,
          color: '#92400E',
          margin: [0, 4, 0, 14],
        },
        {
          table: {
            widths: ['32%', '68%'],
            body: [
              [etq('Talonario'), val(reg.talonario_codigo ?? '—')],
              [etq('Fecha del recibo físico'), val(reg.fecha_efectiva)],
              [etq('Pagador'), val(reg.pagador_nombre ?? '—')],
              [etq('DNI'), val(reg.pagador_dni ?? '—')],
              [etq('Atribución histórica'), val(atribucion)],
              [etq('Estado documental'), val(reg.estado)],
              [etq('Método de pago'), val(reg.metodo_pago)],
              [etq('Referencia bancaria'), val(reg.referencia_bancaria ?? '—')],
              [etq('Versión registrada'), val(`v${reg.version_actual}`)],
            ],
          },
          layout: 'lightHorizontalLines',
          margin: [0, 0, 0, 14],
        },
        {
          table: {
            headerRows: 1,
            widths: ['*', '18%', '22%', '20%'],
            body: filasConceptos,
          },
          layout: 'lightHorizontalLines',
          margin: [0, 0, 0, 10],
        },
        {
          text: `TOTAL DOCUMENTAL: S/ ${Number(reg.importe ?? 0).toFixed(2)}`,
          fontSize: 12,
          bold: true,
          alignment: 'right' as const,
          color: C.negro,
          margin: [0, 4, 0, 10],
        },
        ...notas,
        {
          text: `${leyenda}. Este documento es una reproducción informativa de un registro físico histórico digitalizado y no constituye un comprobante de pago digital ni un nuevo recibo RIB.`,
          fontSize: 7.5,
          italics: true,
          color: C.grisTxt,
          margin: [0, 20, 0, 0],
        },
      ],
    } as unknown as DocDefinition;
  }

  /** Genera y abre en nueva pestaña la copia PDF de un recibo físico histórico. */
  async generarCopiaHistoricaYAbrir(reg: RegistroHistorialUnificado): Promise<void> {
    const pm = await this.cargarModulo();
    await pm.createPdf(this.construirDefinicionCopiaHistorica(reg)).open();
  }
}

// ---------------------------------------------------------------------------
// Helpers de celda — ARQUEO (azul fijo)
// ---------------------------------------------------------------------------
function etq(text: string): TableCell {
  return { text, fontSize: 8.5, bold: true, color: C.grisTxt };
}
function val(text: string): TableCell {
  return { text, fontSize: 10, color: C.negro };
}
function encTH(text: string, alignment: 'left' | 'center' | 'right' = 'left'): TableCell {
  return { text, fontSize: 8, bold: true, color: 'white', fillColor: C.azulClaro, alignment };
}

// ---------------------------------------------------------------------------
// Helpers de celda — RECIBO (colores dinámicos desde ColoresRecibo)
// ---------------------------------------------------------------------------
function etqR(text: string, R: ColoresRecibo): TableCell {
  return { text, fontSize: 8.5, bold: true, color: R.grisTxt };
}
function valR(text: string, R: ColoresRecibo): TableCell {
  return { text, fontSize: 10, color: R.negro };
}

import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import * as XLSX from 'xlsx';
import { Captura, Catalogos, Detalle, Documento, Estado, Filtros, Moneda, OperacionesHistoricasService,
  ReferenciaErp, Resultado, Tipo, CategoriaReferencia, Vigencia } from './operaciones-historicas.service';

export const TIPOS: ReadonlyArray<{ id: Tipo; nombre: string }> = [
  { id: 'INGRESO', nombre: 'Otros ingresos' }, { id: 'EGRESO', nombre: 'Egresos' }, { id: 'BANCO', nombre: 'Bancos' },
];
export const ESTADOS: Readonly<Record<Estado, string>> = {
  PENDIENTE: 'Pendiente', OBSERVADO: 'Observado', CONTRASTE: 'Contraste con ERP', ANULADO: 'Anulado documentalmente',
};
const CLASES_INGRESO = [
  { id: 'PARQUEO', nombre: 'Parqueo' }, { id: 'SSHH', nombre: 'Servicios higiénicos' },
  { id: 'ESPACIOS', nombre: 'Alquiler de espacios' }, { id: 'PUBLICIDAD', nombre: 'Publicidad' },
  { id: 'OTRO_AUTORIZADO', nombre: 'Otro concepto autorizado' },
];
const CLASES_BANCO = [
  { id: 'INGRESO_TERCERO', nombre: 'Ingreso de terceros' }, { id: 'EGRESO_REAL', nombre: 'Egreso real' },
  { id: 'TRASLADO_INTERNO', nombre: 'Traslado entre cuentas propias' },
  { id: 'YA_REGISTRADA', nombre: 'Operación registrada en otro módulo' },
  { id: 'RECAUDACION_DEPOSITADA', nombre: 'Depósito de efectivo ya recaudado' },
  { id: 'POR_IDENTIFICAR', nombre: 'Pendiente de identificar' },
];
const OPERACIONES = [
  { id: 'DEPOSITO', nombre: 'Depósito' }, { id: 'RETIRO', nombre: 'Retiro' },
  { id: 'TRANSFERENCIA', nombre: 'Transferencia' }, { id: 'COMISION', nombre: 'Comisión o cargo' },
  { id: 'ABONO', nombre: 'Abono' }, { id: 'PAGO_DIRECTO', nombre: 'Pago directo' },
];

function capturaVacia(tipo: Tipo = 'INGRESO'): Captura {
  return {
    tipo, fecha: '', periodo: '', importe: null, moneda: 'PEN', concepto_id: null, categoria_id: null,
    cuenta_id: null, cuenta_destino_id: null,
    clasificacion: tipo === 'BANCO' ? 'POR_IDENTIFICAR' : tipo === 'INGRESO' ? 'PARQUEO' : 'GASTO_DOCUMENTAL',
    descripcion: '', fuente: '', referencia: null, ubicacion_fuente: null, medio: null, evidencia: null, observaciones: null,
    subcategoria: null, beneficiario: null, tipo_respaldo: null, procedencia: null,
    referencia_bancaria: null, operacion: null, folio_fisico: false,
  };
}

@Component({
  selector: 'app-operaciones-historicas',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './operaciones-historicas.component.html',
  styleUrl: './operaciones-historicas.component.css',
})
export class OperacionesHistoricasComponent implements OnInit {
  private readonly service = inject(OperacionesHistoricasService);
  readonly catalogos = signal<Catalogos | null>(null);
  readonly esAdmin = computed(() => this.catalogos()?.rol === 'Administrador');
  readonly tiposDisponibles = computed(() => this.esAdmin() ? TIPOS : TIPOS.slice(0, 1));
  readonly panel = signal<'captura' | 'revision' | 'avance'>('captura');
  readonly error = signal('');
  readonly mensaje = signal('');
  readonly ocupado = signal(false);
  readonly incierto = signal(false);
  readonly documento = signal<Detalle | null>(null);
  readonly resultado = signal<Resultado | null>(null);
  readonly limite = 50;
  readonly estados = Object.entries(ESTADOS);
  readonly clasesIngreso = CLASES_INGRESO;
  readonly clasesBanco = CLASES_BANCO;
  readonly operaciones = OPERACIONES;
  readonly nombresReferencia: Record<CategoriaReferencia, string> = {
    OPERACION_FINANCIERA: 'Operación financiera registrada', DOCUMENTO_HISTORICO: 'Documento histórico',
    REGULARIZACION_INFORMATIVA: 'Regularización informativa de tarjetas', TRASLADO_INTERNO: 'Traslado interno',
    RECAUDACION_DEPOSITADA: 'Depósito de recaudación previa', MOVIMIENTO_BANCARIO: 'Movimiento bancario',
    APLICACION_SALDO: 'Aplicación de saldo a favor', SIN_ENTRADA_MONETARIA: 'Sin entrada monetaria',
    ABONO_TARJETA: 'Abono previo de tarjeta',
  };
  readonly estadosReferencia: Record<Vigencia, string> = {
    VIGENTE: 'Sin cambios observados', MODIFICADA: 'Modificada tras el contraste',
    ANULADA: 'Anulada tras el contraste', NO_DISPONIBLE: 'Referencia no disponible',
  };
  readonly nivelesCoincidencia = {
    REFERENCIA: 'Referencia coincidente',
    REFERENCIA_FECHA_IMPORTE: 'Referencia, fecha e importe coincidentes',
    FECHA_E_IMPORTE: 'Fecha e importe',
  };
  agrupacionAvance: 'dia' | 'mes' = 'dia';
  readonly nombresEstado = ESTADOS;
  readonly tipos = TIPOS;

  captura = capturaVacia();
  filtros: Filtros = { desde: '2026-01-01', hasta: '2026-12-31', tipo: null, estado: null, busqueda: '' };
  filtrosActivos: Filtros = { ...this.filtros };
  offset = 0;
  estadoRevision: Estado = 'OBSERVADO';
  motivo = '';
  referencia: { origen: string; id: number } | undefined;
  posibleFaltante = false;
  origenManual = '';
  idManual: number | null = null;
  meta: number | null = null;
  cierre: number | null = null;
  monedaComparacion: Moneda = 'PEN';
  edicion: Documento | null = null;
  private clave = crypto.randomUUID();

  async ngOnInit(): Promise<void> {
    await this.ejecutar(async () => {
      this.catalogos.set(await this.service.catalogos());
      if (!this.catalogos()?.habilitado) {
        this.panel.set('revision');
        await this.cargarResultados();
      }
    });
  }

  async mostrar(panel: 'captura' | 'revision' | 'avance'): Promise<void> {
    if (this.ocupado()) return;
    this.panel.set(panel);
    this.documento.set(null);
    if (panel !== 'captura') await this.consultar(0);
  }

  cambiarTipo(tipo: Tipo): void {
    if (tipo === this.captura.tipo) return;
    this.captura = { ...capturaVacia(tipo), fecha: this.captura.fecha, periodo: this.captura.periodo };
    this.clave = crypto.randomUUID();
  }

  fechaCambiada(fecha: string): void {
    this.captura.fecha = fecha;
    if (!this.captura.periodo) this.captura.periodo = fecha.slice(0, 7);
  }

  claseBancoCambiada(clase: string): void {
    this.captura.clasificacion = clase;
    if (clase !== 'TRASLADO_INTERNO') this.captura.cuenta_destino_id = null;
  }

  cuentaCambiada(id: number | null): void {
    this.captura.cuenta_id = id;
    const cuenta = this.catalogos()?.cuentas.find(fila => fila.id === id);
    if (cuenta) this.captura.moneda = cuenta.moneda;
  }

  resetear(): void {
    const tipo = this.captura.tipo;
    this.captura = capturaVacia(tipo);
    this.edicion = null;
    this.motivo = '';
    this.clave = crypto.randomUUID();
    this.incierto.set(false);
  }

  async guardar(): Promise<void> {
    if (!this.catalogos()?.habilitado) return;
    if (this.captura.folio_fisico) {
      this.error.set('Los folios de talonarios se registran en Recibos Históricos.');
      return;
    }
    await this.ejecutar(async () => {
      let idGuardado: number | undefined;
      try {
        const control = this.edicion ? { id: this.edicion.id, version: this.edicion.version, motivo: this.motivo }
          : { solicitud: this.clave };
        const dato = await this.service.guardar(this.captura, control);
        this.incierto.set(false);
        idGuardado = dato.id;
      } catch (error) {
        if (!this.edicion && /network|timeout|timed out|aborted|abort|fetch/i.test(this.mensajeError(error))) {
          this.incierto.set(true);
        }
        throw error;
      }
      this.resetear();
      this.panel.set('revision');
      this.mensaje.set('Documento guardado. Puede abrirlo para revisar posibles coincidencias.');
      await this.cargarResultados();
      await this.cargarDetalle(idGuardado);
    });
  }

  async consultar(offset = 0): Promise<void> {
    this.offset = Math.max(0, offset);
    this.filtrosActivos = { ...this.filtros };
    this.resultado.set(null);
    this.meta = null;
    this.cierre = null;
    await this.ejecutar(() => this.cargarResultados());
  }

  async abrir(id: number): Promise<void> {
    await this.ejecutar(() => this.cargarDetalle(id));
  }

  editar(doc: Documento): void {
    this.captura = {
      ...capturaVacia(doc.tipo), ...doc.datos, fecha: doc.fecha, periodo: doc.periodo.slice(0, 7), importe: doc.importe,
      moneda: doc.moneda, concepto_id: doc.concepto_id, categoria_id: doc.categoria_id, cuenta_id: doc.cuenta_id,
      cuenta_destino_id: doc.cuenta_destino_id, clasificacion: doc.clasificacion, descripcion: doc.descripcion, fuente: doc.fuente,
    };
    this.edicion = doc;
    this.motivo = '';
    this.documento.set(null);
    this.panel.set('captura');
  }

  seleccionarReferencia(fila: ReferenciaErp): void {
    this.estadoRevision = 'CONTRASTE';
    this.referencia = { origen: fila.origen, id: fila.id };
    this.origenManual = '';
    this.idManual = null;
  }

  async revisar(doc: Documento): Promise<void> {
    await this.ejecutar(async () => {
      const referencia = this.estadoRevision === 'CONTRASTE'
        ? this.referencia ?? (this.origenManual && this.idManual ? { origen: this.origenManual, id: this.idManual } : undefined)
        : undefined;
      await this.service.revisar(doc, this.estadoRevision, this.motivo,
        this.estadoRevision === 'OBSERVADO' && this.posibleFaltante, referencia);
      this.mensaje.set('Revisión documental guardada.');
      await this.cargarResultados();
      await this.cargarDetalle(doc.id);
    });
  }

  async exportar(): Promise<void> {
    await this.ejecutar(async () => {
      const datos = await this.service.listar(this.filtrosActivos, 1000);
      if (datos.total > datos.items.length) {
        throw new Error('Acote el período a un máximo de 1000 documentos por archivo.');
      }
      XLSX.writeFile(this.libro(datos), 'Operaciones_documentales_2026.xlsx');
    });
  }

  libro(datos: Resultado): XLSX.WorkBook {
    const libro = XLSX.utils.book_new();
    for (const { id, nombre } of TIPOS) {
      const filas = datos.items.filter(doc => doc.tipo === id).map(doc => ({
        Folio: doc.id, 'Fecha efectiva': doc.fecha, 'Mes asociado': doc.periodo, Digitado: doc.digitado_at,
        Responsable: doc.operador, Naturaleza: this.etiquetaClase(doc.clasificacion), Estado: ESTADOS[doc.estado],
        Moneda: doc.moneda, 'Importe documental': doc.importe, 'Referencia ERP': doc.contraste?.id ?? null,
        'Origen ERP': doc.contraste?.origen ?? null, 'Categoría de referencia': doc.contraste ? this.nombresReferencia[doc.contraste.categoria_referencia] : null,
        'Importe del snapshot referencial': doc.contraste?.importe ?? null,
        'Vigencia de la referencia': doc.vigencia_contraste ? this.estadosReferencia[doc.vigencia_contraste] : null,
        'Saldo aplicado según ERP': doc.contraste?.saldo_aplicado ?? null,
        'Posible faltante': doc.posible_faltante ? 'Sí' : 'No',
        'Diferencia por explicar': doc.contraste ? Number((doc.importe - doc.contraste.importe).toFixed(2)) : null,
        Concepto: doc.concepto, Categoría: doc.categoria, Cuenta: doc.cuenta, 'Cuenta destino': doc.cuenta_destino,
        Descripción: doc.descripcion, Fuente: doc.fuente, ...doc.datos, Indicios: doc.coincidencias ?? 0,
      }));
      XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(filas), nombre);
    }
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(datos.resumen.map(r => ({ ...r, clasificacion: this.etiquetaClase(r.clasificacion) }))), 'Resumen documental');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(datos.erp.map(r => ({
      Moneda: r.moneda, Categoría: this.nombresReferencia[r.categoria_referencia], Estado: this.estadosReferencia[r.vigencia],
      Referencias: r.operaciones_erp, 'Importe del snapshot referencial': r.importe_erp,
    }))), 'Referencias sin repetir');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(datos.avance), 'Avance diario');
    XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet(this.avanceMensual(datos.avance)), 'Avance mensual');
    if (this.comparacionDisponible() && (this.meta !== null || this.cierre !== null)) {
      XLSX.utils.book_append_sheet(libro, XLSX.utils.json_to_sheet([{
        Mes: this.filtrosActivos.desde.slice(0, 7), Tipo: this.filtrosActivos.tipo, Moneda: this.monedaComparacion,
        'Meta indicada': this.meta, 'Cierre documental indicado': this.cierre,
        'Vigentes del tipo y moneda': this.totalesComparacion().cantidad,
        'Importe documental vigente': this.totalesComparacion().importe,
      }]), 'Referencia de cierre');
    }
    return libro;
  }

  comparacionDisponible(): boolean {
    const { desde, hasta, tipo, estado, busqueda } = this.filtrosActivos;
    if (!tipo || estado || busqueda || !desde.endsWith('-01')) return false;
    const [anio, mes] = desde.split('-').map(Number);
    const ultimo = new Date(Date.UTC(anio, mes, 0)).toISOString().slice(0, 10);
    return hasta === ultimo;
  }

  totalesComparacion(): { cantidad: number; importe: number } {
    const filas = this.resultado()?.resumen.filter(r => r.moneda === this.monedaComparacion && r.estado !== 'ANULADO') ?? [];
    return filas.reduce((a, r) => ({ cantidad: a.cantidad + r.cantidad, importe: a.importe + r.importe_documental }),
      { cantidad: 0, importe: 0 });
  }

  etiquetaClase(clase: string): string {
    if (clase === 'GASTO_DOCUMENTAL') return 'Gasto documental';
    return [...CLASES_INGRESO, ...CLASES_BANCO].find(c => c.id === clase)?.nombre ?? clase;
  }

  avanceMensual(filas: Resultado['avance']): Resultado['avance'] {
    const grupos = new Map<string, Resultado['avance'][number]>();
    for (const fila of filas) {
      const clave = [fila.mes, fila.operador_id, fila.tipo, fila.estado].join(':');
      const existe = grupos.get(clave);
      if (existe) existe.cantidad += fila.cantidad;
      else grupos.set(clave, { ...fila, dia: '' });
    }
    return [...grupos.values()];
  }

  coincidenciasPagina(): number {
    return this.resultado()?.items.reduce((sum, row) => sum + (row.coincidencias ?? 0), 0) ?? 0;
  }

  diferenciaDocumental(): number | null {
    return this.cierre === null ? null : this.cierre - this.totalesComparacion().importe;
  }

  private async cargarResultados(): Promise<void> {
    this.resultado.set(await this.service.listar(this.filtrosActivos, this.limite, this.offset));
  }

  private async cargarDetalle(id: number): Promise<void> {
    this.documento.set(await this.service.detalle(id));
    this.estadoRevision = this.documento()?.documento.estado === 'ANULADO' ? 'PENDIENTE' : 'OBSERVADO';
    this.motivo = '';
    this.referencia = undefined;
    this.posibleFaltante = this.documento()?.documento.posible_faltante ?? false;
    this.origenManual = '';
    this.idManual = null;
  }

  private async ejecutar(trabajo: () => Promise<void>): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set('');
    this.mensaje.set('');
    try {
      await trabajo();
    } catch (error) {
      this.error.set(this.mensajeError(error));
    } finally {
      this.ocupado.set(false);
    }
  }

  private mensajeError(error: unknown): string {
    return error instanceof Error ? error.message : 'No se pudo completar la operación documental.';
  }
}

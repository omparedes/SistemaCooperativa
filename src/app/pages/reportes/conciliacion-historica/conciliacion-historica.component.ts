import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  ConciliacionHistoricaService, Diferencia, Expediente, Fuente, Grupo, Panel, Referencia,
} from './conciliacion-historica.service';

const FUENTES = {
  FISICOS: 'Recibos físicos', RIB: 'Pagos digitales RIB', ABONOS_TARJETA: 'Abonos ERP de tarjetas',
  REGULARIZACIONES: 'Regularizaciones de tarjetas', OTROS_INGRESOS: 'Otros ingresos', EGRESOS: 'Egresos',
  BANCO: 'Movimientos bancarios', TRASLADOS: 'Traslados internos',
};

const ETIQUETAS: Record<string, string> = {
  ...FUENTES,
  FIN002B: 'Operaciones Históricas', PAGOS: 'Pagos ERP', RECIBOS_HISTORICOS: 'Recibos Históricos',
  INGRESOS_INTERNOS: 'Ingresos internos ERP', GASTOS: 'Gastos ERP',
  RECAUDACION_ABONOS: 'Recaudación de tarjetas ERP', MOVIMIENTOS_BANCARIOS: 'Banco ERP',
  MONETARIA: 'Monetaria', DOCUMENTAL: 'Documental', INFORMATIVA: 'Informativa', REFERENCIAL: 'Referencial',
  ABONO_ERP: 'Abono ya registrado', MOVIMIENTO_BANCARIO: 'Movimiento bancario',
  SIN_ENTRADA_MONETARIA: 'Sin entrada monetaria', APLICACION_SALDO: 'Aplicación de saldo',
  TRASLADO_INTERNO: 'Traslado entre cuentas propias', RECAUDACION_DEPOSITADA: 'Depósito de recaudación previa',
  BORRADOR: 'Borrador', VIGENTE: 'Vigente', ANULADO: 'Anulado', PENDIENTE: 'Pendiente de revisión',
  OBSERVADO: 'Observado', REGISTRADO_PENDIENTE: 'Registrado pendiente', CONTRASTE: 'Contrastado',
  CONCILIADO_EXISTENTE: 'Conciliado con operación existente', RECONOCIDO_FALTANTE: 'Faltante reconocido previamente',
  POSIBLE_FALTANTE: 'Posible faltante', VINCULO_PAGO_NO_VIGENTE: 'El pago vinculado ya no está vigente',
  IMPORTE_FISICO_DISTINTO_DEL_PAGO: 'Importe físico distinto del pago vinculado',
  CONTRASTE_MODIFICADA: 'Referencia modificada', CONTRASTE_ANULADA: 'Referencia anulada',
  CONTRASTE_NO_DISPONIBLE: 'Referencia no disponible', PENDIENTE_REVISION: 'Pendiente de revisión',
  CONTRASTE_VIGENTE: 'Referencia vigente',
  DISTINTAS: 'Operaciones distintas', COINCIDENCIA: 'Coincidencia documental',
  POSIBLE_DUPLICIDAD: 'Posible duplicidad', CORROBORADA: 'Duplicidad corroborada documentalmente',
  INSUFICIENTE: 'Información insuficiente', ALTA_PRIORIDAD_DOCUMENTAL: 'Alta prioridad documental',
  MEDIA: 'Media', BAJA: 'Baja', INDETERMINADA: 'Indeterminada', OTRO: 'Otro',
  MIGRACION_O_SALDO_INICIAL: 'Indicio de migración o saldo inicial',
  META_GLOBAL_TODOS: 'Meta global · todos los folios',
  REFERENCIA_TODOS: 'Referencia mensual · todos los folios',
  REFERENCIA_INDIVIDUALES: 'Referencia mensual · solo individuales',
  TALONARIOS_CON_META: 'Solo talonarios con meta',
  TODOS_LOS_FOLIOS: 'Todos los folios del mes',
  SOLO_INDIVIDUALES: 'Solo recibos individuales vigentes (importe)',
};
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const PAGINA = 25;
type Vista = 'panel' | 'diferencias' | 'cierres' | 'grupos';

@Component({
  selector: 'app-conciliacion-historica',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './conciliacion-historica.component.html',
  styleUrl: './conciliacion-historica.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConciliacionHistoricaComponent implements OnInit {
  private readonly servicio = inject(ConciliacionHistoricaService);
  readonly vistas: ReadonlyArray<{ id: Vista; titulo: string }> = [
    { id: 'panel', titulo: 'Panel' }, { id: 'diferencias', titulo: 'Diferencias' },
    { id: 'cierres', titulo: 'Referencias de cierre' }, { id: 'grupos', titulo: 'Expedientes' },
  ];
  readonly meses = MESES;
  readonly fuentes = Object.keys(FUENTES);
  readonly resultados = ['PENDIENTE', 'DISTINTAS', 'COINCIDENCIA', 'POSIBLE_DUPLICIDAD',
    'CORROBORADA', 'APLICACION_SALDO', 'INSUFICIENTE'];
  readonly confianzas = ['ALTA_PRIORIDAD_DOCUMENTAL', 'MEDIA', 'BAJA', 'INDETERMINADA'];
  readonly origenes = ['RIB', 'MIGRACION_O_SALDO_INICIAL', 'OTRO'];
  readonly vista = signal<Vista>('panel');
  readonly mes = signal<number | null>(null);
  readonly fuente = signal('');
  readonly estado = signal('');
  readonly panel = signal<Panel | null>(null);
  readonly diferencias = signal<Diferencia[]>([]);
  readonly referencias = signal<Referencia[]>([]);
  readonly grupos = signal<Grupo[]>([]);
  readonly historialCierre = signal<Referencia[]>([]);
  readonly expediente = signal<Expediente | null>(null);
  readonly referencia = signal<Referencia | null>(null);
  readonly trabajando = signal(false);
  readonly error = signal('');
  readonly aviso = signal('');
  readonly pagina = signal(0);
  readonly haySiguiente = signal(false);
  readonly paginaHistorial = signal(0);
  readonly hayHistorialSiguiente = signal(false);
  readonly consultado = signal(false);
  readonly horaLima = '-0500';
  filtros = { pagador: '', puesto: '', metodo: '', origen: '', confianza: '' };
  revision = { estado: 'PENDIENTE', observacion: '', evidencia: '' };

  readonly estadosPanel = computed(() => [...new Set(this.panel()?.fuentes.map(f => f.estado) ?? [])].sort());
  readonly fuentesFiltradas = computed(() => (this.panel()?.fuentes ?? []).filter(f =>
    (this.mes() === null || f.mes === this.mes()) &&
    (!this.fuente() || f.fuente === this.fuente()) && (!this.estado() || f.estado === this.estado())));
  readonly resumen = computed(() => {
    const mapa = new Map<string, Fuente>();
    for (const f of this.fuentesFiltradas()) {
      const clave = [f.fuente, f.origen, f.naturaleza, f.estado, f.moneda].join('|');
      const anterior = mapa.get(clave);
      mapa.set(clave, anterior ? {
        ...anterior, cantidad: anterior.cantidad + f.cantidad, importe: anterior.importe + f.importe,
        diferencias: anterior.diferencias + f.diferencias,
      } : { ...f });
    }
    return [...mapa.values()].sort((a, b) => a.fuente.localeCompare(b.fuente) || a.origen.localeCompare(b.origen)
      || a.naturaleza.localeCompare(b.naturaleza) || a.estado.localeCompare(b.estado) || a.moneda.localeCompare(b.moneda));
  });
  readonly fechas = computed(() => {
    const visibles = new Set(this.fuentesFiltradas().map(f => f.fuente));
    return (this.panel()?.fechas ?? []).filter(f =>
      (!this.fuente() || f.fuente === this.fuente()) && visibles.has(f.fuente) &&
      (!this.estado() || f.estado === this.estado()) &&
      (this.mes() === null || Number(f.mes_efectivo.slice(5, 7)) === this.mes()));
  });
  readonly cuadro = computed(() => {
    const series = this.panel()?.fuentes ?? [];
    return (this.panel()?.meses ?? []).filter(m => this.mes() === null || this.mes() === m.mes).map(m => {
      const filas = series.filter(f => f.mes === m.mes && f.naturaleza !== 'APLICACION_SALDO');
      const contar = (predicado: (f: Fuente) => boolean) =>
        filas.filter(predicado).reduce((total, f) => total + f.cantidad, 0);
      return {
        ...m,
        ribVigentes: contar(f => f.fuente === 'RIB' && f.estado === 'VIGENTE'),
        ribAnulados: contar(f => f.fuente === 'RIB' && f.estado === 'ANULADO'),
        contrastados: m.conciliados_vigentes + contar(f => f.estado === 'CONTRASTE_VIGENTE'),
        observados: filas.reduce((total, f) => total + f.diferencias, 0),
      };
    });
  });

  ngOnInit(): void { void this.cargarPanel(); }

  etiqueta(valor: string): string { return ETIQUETAS[valor] ?? valor.replaceAll('_', ' '); }
  nombreMes(mes: number): string { return MESES[mes - 1] ?? 'No determinado'; }
  fechaLima(valor: string): string { return valor.slice(0, 16).replace('T', ' '); }

  async cambiarVista(vista: Vista): Promise<void> {
    this.vista.set(vista);
    this.estado.set('');
    this.expediente.set(null);
    this.referencia.set(null);
    this.error.set('');
    this.aviso.set('');
    if (vista === 'panel') {
      if (!this.panel()) await this.cargarPanel();
    } else {
      if (vista === 'diferencias' && !this.panel()) await this.cargarPanel();
      await this.buscar();
    }
  }

  async cargarPanel(): Promise<void> {
    await this.ejecutar(async () => this.panel.set(await this.servicio.consultar<Panel>('panel')));
  }

  async buscar(pagina = 0): Promise<void> {
    this.consultado.set(false);
    this.pagina.set(pagina);
    this.haySiguiente.set(false);
    this.expediente.set(null);
    this.referencia.set(null);
    const base = { mes: this.mes(), fuente: this.fuente(), estado: this.estado(), offset: pagina * PAGINA };
    await this.ejecutar(async () => {
      switch (this.vista()) {
        case 'diferencias':
          this.diferencias.set(this.paginaDe(await this.servicio.consultar<Diferencia[]>('diferencias', base)));
          break;
        case 'cierres':
          this.referencias.set(this.paginaDe(await this.servicio.consultar<Referencia[]>('cierres', base)));
          break;
        case 'grupos':
          this.grupos.set(this.paginaDe(await this.servicio.consultar<Grupo[]>('grupos', { ...base, ...this.filtros })));
          break;
      }
      this.consultado.set(true);
    });
  }

  nuevaReferencia(): void {
    this.referencia.set({
      clave: null, version: 0, mes: this.mes() ?? 1, fuente: this.fuente() || 'FISICOS', moneda: 'PEN',
      completo: false, base_folios: null, alcance: '', documento: '', importe: null, esperado: null,
      observacion: null, evidencia: '',
    });
    this.historialCierre.set([]);
    this.paginaHistorial.set(0);
    this.hayHistorialSiguiente.set(false);
  }

  async abrirReferencia(referencia: Referencia, pagina = 0): Promise<void> {
    if (pagina === 0) this.referencia.set({ ...referencia });
    await this.ejecutar(async () => {
      const filas = await this.servicio.consultar<Referencia[]>('historial_cierre', {
        clave: referencia.clave, offset: pagina * PAGINA,
      });
      this.historialCierre.set(filas.slice(0, PAGINA));
      this.paginaHistorial.set(pagina);
      this.hayHistorialSiguiente.set(filas.length > PAGINA);
    });
  }

  async guardarReferencia(referencia: Referencia): Promise<void> {
    let guardado: Referencia | undefined;
    await this.ejecutar(async () => {
      guardado = await this.servicio.consultar<Referencia>('guardar_cierre', {
        ...referencia, base_folios: referencia.completo && referencia.fuente === 'FISICOS' ? referencia.base_folios : null,
      });
      this.panel.set(null);
    });
    if (guardado) {
      await this.buscar();
      await this.abrirReferencia(guardado);
      this.aviso.set('Referencia guardada.');
    }
  }

  async abrirExpediente(grupo: string, pagina = 0): Promise<void> {
    if (pagina === 0) this.expediente.set(null);
    await this.ejecutar(async () => {
      const detalle = await this.servicio.consultar<Expediente>('expediente', { grupo, offset: pagina * PAGINA });
      this.mostrarExpediente(detalle, pagina);
      if (pagina === 0) {
        const ultima = detalle.historial[0];
        this.revision = { estado: detalle.estado, observacion: ultima?.observacion ?? '', evidencia: ultima?.evidencia ?? '' };
      }
    });
  }

  async guardarExpediente(detalle: Expediente): Promise<void> {
    await this.ejecutar(async () => {
      const guardado = await this.servicio.consultar<Expediente>('guardar_expediente', {
        ...this.revision, grupo: detalle.grupo, huella: detalle.huella, version: detalle.version,
      });
      this.mostrarExpediente(guardado, 0);
      this.grupos.update(grupos => grupos.map(g => g.grupo === guardado.grupo ? {
        ...g, estado: guardado.estado, version: guardado.version, desactualizado: guardado.desactualizado,
        relacionados: guardado.relacionados,
      } : g));
      this.aviso.set('Revisión documental guardada.');
    });
  }

  async exportar(): Promise<void> {
    const panel = this.panel();
    if (!panel) return;
    await this.ejecutar(async () => {
      const xlsx = await import('xlsx');
      xlsx.writeFile(this.libro(panel, xlsx), 'Conciliacion_Historica_2026.xlsx');
    });
  }

  libro(panel: Panel, xlsx: typeof import('xlsx')) {
    const libro = xlsx.utils.book_new();
    const hoja = (nombre: string, filas: Array<Record<string, string | number | null>>) =>
      xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(filas), nombre.substring(0, 28), true);
    hoja('Avance físico mensual', this.cuadro().map(m => ({
      Mes: this.nombreMes(m.mes), 'Folios individuales': m.folios_individuales, 'Folios regularización': m.folios_regularizacion,
      'Total folios': m.total_folios, Vigentes: m.vigentes, Borradores: m.borradores, Anulados: m.anulados,
      'Revisados vigentes': m.revisados_vigentes, 'Revisiones desactualizadas': m.revisiones_desactualizadas,
      'Conciliados vigentes': m.conciliados_vigentes, Pendientes: m.pendientes,
      'Ámbito de meta': m.meta_ambito ? this.etiqueta(m.meta_ambito) : 'No determinado',
      'Folios comparados': m.folios_comparados ?? 'No determinado',
      'Talonarios con meta': m.talonarios_meta,
      Esperados: m.esperado ?? 'No determinado', 'Avance digitación (%)': m.avance_digitacion ?? 'No determinado',
      'Avance revisión (%)': m.avance_revision ?? 'No determinado',
      'Cierre comparable PEN': m.importe_cierre ?? 'No determinado', 'Diferencia PEN': m.diferencia_importe ?? 'No determinada',
      'Importe legado sin alcance confirmado': m.importe_legado_alcance_desconocido,
    })));
    const porNaturaleza = new Map<string, Fuente[]>();
    for (const f of this.fuentesFiltradas()) {
      const clave = `${f.fuente} ${f.naturaleza}`;
      porNaturaleza.set(clave, [...(porNaturaleza.get(clave) ?? []), f]);
    }
    for (const [nombre, filas] of porNaturaleza) {
      hoja(nombre, filas.map(f => ({
        Mes: this.nombreMes(f.mes), Fuente: this.etiqueta(f.fuente), Origen: this.etiqueta(f.origen),
        Naturaleza: this.etiqueta(f.naturaleza), Estado: this.etiqueta(f.estado), Moneda: f.moneda,
        Cantidad: f.cantidad, Importe: f.importe, Diferencias: f.diferencias,
      })));
    }
    hoja('Fechas y períodos', this.fechas().map(f => ({
      Fuente: this.etiqueta(f.fuente), Origen: this.etiqueta(f.origen), Estado: this.etiqueta(f.estado), Efectivo: f.mes_efectivo,
      Digitación: f.mes_digitacion ?? 'No determinada', 'Período declarado': f.periodo ?? 'No determinado',
      Cantidad: f.cantidad,
    })));
    hoja('Referencias mensuales', [
      ...panel.metas.filter(m => (!this.mes() || m.mes === this.mes()) && (!this.fuente() || this.fuente() === 'FISICOS'))
        .map(m => ({ Mes: this.nombreMes(m.mes), Fuente: 'Recibos físicos',
          Alcance: m.codigo_talonario ? 'Talonario ' + m.codigo_talonario : 'Meta global',
          Documento: m.fuente_confirmacion, Moneda: 'PEN', Importe: m.monto_cierre_referencia ?? 'No determinado',
          'Base confirmada para importe': 'No determinada',
          Esperados: m.cantidad_esperada })),
      ...panel.referencias.filter(r => (!this.mes() || r.mes === this.mes()) && (!this.fuente() || this.fuente() === r.fuente))
        .map(r => ({ Mes: this.nombreMes(r.mes), Fuente: this.etiqueta(r.fuente), Alcance: r.alcance,
          Documento: r.documento, Moneda: r.moneda, Importe: r.importe ?? 'No determinado',
          'Base confirmada para importe': r.base_folios === 'SOLO_INDIVIDUALES' ? 'Recibos individuales vigentes' : 'No comparable',
          Esperados: r.esperado ?? 'No determinado' })),
    ]);
    return libro;
  }

  private mostrarExpediente(detalle: Expediente, pagina: number): void {
    this.hayHistorialSiguiente.set(detalle.historial.length > PAGINA);
    this.paginaHistorial.set(pagina);
    this.expediente.set({ ...detalle, historial: detalle.historial.slice(0, PAGINA) });
  }

  private paginaDe<T>(filas: T[]): T[] {
    this.haySiguiente.set(filas.length > PAGINA);
    return filas.slice(0, PAGINA);
  }

  private async ejecutar(tarea: () => Promise<void>): Promise<void> {
    this.trabajando.set(true);
    this.error.set('');
    this.aviso.set('');
    try {
      await tarea();
    } catch (err) {
      this.error.set(err instanceof Error ? err.message : 'No se pudo completar la operación.');
    } finally {
      this.trabajando.set(false);
    }
  }
}

import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  AlcanceSerie,
  NumeracionDocumentalService,
  PanelNumeracion,
  PoliticaRectificacion,
  previsualizarFormatoLocal,
  ReglaEjercicio,
  SerieConfigItem,
} from './numeracion-documental.service';

@Component({
  selector: 'app-numeracion-documental',
  standalone: true,
  imports: [FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  templateUrl: './numeracion-documental.component.html',
})
export class NumeracionDocumentalComponent implements OnInit {
  private readonly svc = inject(NumeracionDocumentalService);

  readonly cargando = signal(false);
  readonly guardando = signal(false);
  readonly error = signal<string | null>(null);
  readonly mensaje = signal<string | null>(null);
  readonly panel = signal<PanelNumeracion | null>(null);
  readonly ejercicioFiltro = signal<number | 'todos'>('todos');

  // Formulario de nueva versión (siempre nace en BORRADOR) — valores Adenda 01 (S27/I27)
  readonly formEjercicio = signal<number>(2027);
  readonly formSerie = signal<string>('SOC');
  readonly formAlcance = signal<AlcanceSerie>('SOCIO');
  readonly formPrefijo = signal<string>('S27');
  readonly formSeparador = signal<'-' | '/' | ''>('-');
  readonly formIncluirEjercicio = signal<boolean>(false);
  readonly formAncho = signal<number>(4);
  readonly formInicial = signal<number>(1);
  readonly formVigenciaDesde = signal<string>('2027-01-01');
  readonly formVigenciaHasta = signal<string>('2027-12-31');
  readonly formPolitica = signal<PoliticaRectificacion>('CONSERVAR_VINCULO');
  readonly formMotivo = signal<string>('');

  // Control global (H3: regla única FECHA_EMISION_SERVIDOR)
  readonly controlRegla = signal<ReglaEjercicio>('FECHA_EMISION_SERVIDOR');
  readonly controlMotivo = signal<string>('');

  readonly seriesFiltradas = computed(() => {
    const p = this.panel();
    if (!p) return [];
    const filtro = this.ejercicioFiltro();
    if (filtro === 'todos') return p.series;
    return p.series.filter(s => s.ejercicio === filtro);
  });

  readonly serieSeleccionadaTieneEmisiones = computed(() => {
    const p = this.panel();
    if (!p) return false;
    const ej = Number(this.formEjercicio());
    const sr = this.formSerie().trim().toUpperCase();
    return p.series.some(s => s.ejercicio === ej && s.serie === sr && s.tiene_emisiones);
  });

  readonly vistaPrevia = computed(() =>
    previsualizarFormatoLocal({
      prefijo: this.formPrefijo(),
      separador: this.formSeparador(),
      incluir_ejercicio: this.formIncluirEjercicio(),
      ejercicio: this.formEjercicio(),
      ancho_correlativo: this.formAncho(),
      correlativo_inicial: this.formInicial(),
    }),
  );

  ngOnInit(): void {
    void this.cargar();
  }

  async cargar(): Promise<void> {
    this.cargando.set(true);
    this.error.set(null);
    try {
      const data = await this.svc.obtenerPanel();
      this.panel.set(data);
      this.controlRegla.set('FECHA_EMISION_SERVIDOR');
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo cargar la configuración de numeración documental.');
    } finally {
      this.cargando.set(false);
    }
  }

  cargarEnFormulario(s: SerieConfigItem): void {
    this.formEjercicio.set(s.ejercicio);
    this.formSerie.set(s.serie);
    this.formAlcance.set(s.alcance);
    this.formPrefijo.set(s.prefijo);
    this.formSeparador.set(s.separador);
    this.formIncluirEjercicio.set(s.incluir_ejercicio);
    this.formAncho.set(s.ancho_correlativo);
    this.formInicial.set(s.tiene_emisiones ? s.proximo_correlativo : s.correlativo_inicial);
    this.formVigenciaDesde.set(s.vigencia_desde);
    this.formVigenciaHasta.set(s.vigencia_hasta ?? '');
    this.formPolitica.set(s.politica_rectificacion);
    this.formMotivo.set('');
    this.mensaje.set(null);
    this.error.set(null);
  }

  async guardarVersion(): Promise<void> {
    if (!this.vistaPrevia().ok) {
      this.error.set('Corrija los parámetros de formato antes de guardar la versión.');
      return;
    }
    const motivo = this.formMotivo().trim();
    if (motivo.length < 5) {
      this.error.set('Debe indicar un motivo administrativo de al menos 5 caracteres.');
      return;
    }
    this.guardando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    try {
      const res = await this.svc.guardarSerie({
        ejercicio: Number(this.formEjercicio()),
        serie: this.formSerie().trim().toUpperCase(),
        alcance: this.formAlcance(),
        prefijo: this.formPrefijo().trim().toUpperCase(),
        separador: this.formSeparador(),
        incluir_ejercicio: this.formIncluirEjercicio(),
        ancho_correlativo: Number(this.formAncho()),
        correlativo_inicial: Number(this.formInicial()),
        vigencia_desde: this.formVigenciaDesde(),
        vigencia_hasta: this.formVigenciaHasta().trim() || null,
        politica_rectificacion: this.formPolitica(),
        motivo,
      }, crypto.randomUUID());
      this.mensaje.set(`Versión v${res.version} guardada en estado BORRADOR (sin activar emisión).`);
      this.formMotivo.set('');
      await this.cargar();
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo guardar la configuración de serie.');
    } finally {
      this.guardando.set(false);
    }
  }

  async cambiarEstado(s: SerieConfigItem, estado: 'ACTIVA' | 'INACTIVA' | 'ARCHIVADA'): Promise<void> {
    const motivo = this.controlMotivo().trim() || `Cambio administrativo a ${estado} para ${s.serie}-${s.ejercicio} v${s.version}`;
    if (motivo.length < 5) return;
    this.guardando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    try {
      await this.svc.cambiarEstadoSerie(s.id, estado, motivo, crypto.randomUUID());
      this.mensaje.set(`Serie ${s.serie}-${s.ejercicio} v${s.version} actualizada a ${estado}.`);
      await this.cargar();
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo cambiar el estado de la serie.');
    } finally {
      this.guardando.set(false);
    }
  }

  async cambiarActivacionGlobal(habilitar: boolean): Promise<void> {
    const motivo = this.controlMotivo().trim();
    if (motivo.length < 5) {
      this.error.set('Ingrese un motivo de al menos 5 caracteres para activar o suspender FIN-006.');
      return;
    }
    this.guardando.set(true);
    this.error.set(null);
    this.mensaje.set(null);
    try {
      await this.svc.toggleControl(habilitar, this.controlRegla(), motivo, crypto.randomUUID());
      this.mensaje.set(habilitar
        ? 'Numeración documental FIN-006 activada con FECHA_EMISION_SERVIDOR (America/Lima).'
        : 'Numeración documental FIN-006 suspendida. Nuevos cobros quedan bloqueados hasta reactivación autorizada.');
      this.controlMotivo.set('');
      await this.cargar();
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'No se pudo actualizar el estado global de FIN-006.');
    } finally {
      this.guardando.set(false);
    }
  }

  badgeEstado(estado: string): string {
    switch (estado) {
      case 'ACTIVA': return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300';
      case 'BORRADOR': return 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300';
      case 'INACTIVA': return 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300';
      default: return 'bg-slate-100 text-slate-500 dark:bg-slate-800 dark:text-slate-400';
    }
  }
}

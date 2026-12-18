import { ChangeDetectionStrategy, Component, computed, inject, signal, WritableSignal } from '@angular/core';
import {
  EntradaReciboHistorico,
  EstadoOcupacionFecha,
  RecibosHistoricosPreviewService,
  RegistroPreviewHistorico,
} from '../../../core/services/recibos-historicos-preview.service';

@Component({
  selector: 'app-recibos-historicos-preview',
  standalone: true,
  imports: [],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="mx-auto max-w-6xl space-y-5 p-4 md:p-6">

      <!-- Banner obligatorio de solo lectura / fase H1.1 -->
      <div class="rounded-2xl border border-amber-300 bg-amber-50 p-4 dark:border-amber-700/60 dark:bg-amber-900/30">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p class="text-xs font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              Vista previa y clasificación — Fase H1.1 (Sin escritura en base de datos ni generación de correlativos)
            </p>
            <p class="mt-1 text-xs text-amber-900 dark:text-amber-200">
              Alcance: recibos físicos desde <strong>2026-01-01</strong> hasta corte real configurable por talonario. No inserta pagos, no invoca <code>generar_codigo_transaccion()</code>, ni modifica saldos.
            </p>
          </div>
          <label class="flex items-center gap-2 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 dark:border-amber-700 dark:bg-gray-800 dark:text-gray-200">
            <input type="checkbox"
                   [checked]="svc.cargaHabilitada()"
                   (change)="toggleCarga($event)"/>
            Habilitar captura de simulación (si se desactiva, conserva solo consulta)
          </label>
        </div>
      </div>

      <!-- Configuración de cortes por talonario -->
      <div class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
        <h3 class="mb-3 text-sm font-bold text-gray-800 dark:text-white">
          Configuración de cortes físicos por talonario (sin inventar fecha/hora de cierre)
        </h3>
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-4">
          <div>
            <label class="mb-1 block text-xs text-gray-500">Serie talonario</label>
            <input type="text" placeholder="001"
                   class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="corteSerie()"
                   (input)="onInputSignal(corteSerie, $event)"/>
          </div>
          <div>
            <label class="mb-1 block text-xs text-gray-500">Inicio alcance</label>
            <input type="text" value="2026-01-01" disabled
                   class="h-9 w-full rounded-lg border border-gray-200 bg-gray-100 px-3 text-xs text-gray-500 dark:border-gray-700 dark:bg-gray-800"/>
          </div>
          <div>
            <label class="mb-1 block text-xs text-gray-500">Fecha corte real (opcional)</label>
            <input type="date" min="2026-01-01"
                   class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="corteFecha()"
                   (input)="onInputSignal(corteFecha, $event)"/>
          </div>
          <div class="flex items-end">
            <button type="button" (click)="guardarCorteTalonario()"
                    class="h-9 w-full rounded-lg border border-brand-500 px-3 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-300">
              Aplicar corte en memoria
            </button>
          </div>
        </div>
        <div class="mt-3 flex flex-wrap gap-2">
          @for (t of svc.talonarios(); track t.serie) {
            <span class="rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] text-gray-700 dark:bg-gray-700 dark:text-gray-200">
              Serie {{ t.serie }}: {{ t.fechaInicio }} → {{ t.fechaCorteReal || 'Corte pendiente' }}
            </span>
          }
        </div>
      </div>

      <!-- Formulario de captura simulada -->
      @if (svc.cargaHabilitada()) {
        <div class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
          <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h3 class="text-sm font-bold text-gray-800 dark:text-white">
              Simulador de Clasificación de Recibo Físico (Solo en memoria)
            </h3>
            <span class="text-xs text-gray-400">
              El número físico se conserva como texto con ceros a la izquierda (ej. 000145).
            </span>
          </div>

          @if (errorForm()) {
            <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/30 dark:text-red-300">
              {{ errorForm() }}
            </p>
          }

          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Serie *</label>
              <input type="text" placeholder="001"
                     class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="entrada().serie"
                     (input)="setCampo('serie', $event)"/>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">N.° físico (texto con ceros) *</label>
              <input type="text" placeholder="000145"
                     class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="entrada().numeroFisico"
                     (input)="setCampo('numeroFisico', $event)"/>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Tipo / Estado físico</label>
              <div class="grid grid-cols-2 gap-1.5">
                <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="entrada().tipoPersona"
                        (change)="setCampo('tipoPersona', $event)">
                  <option value="socio">Socio</option>
                  <option value="inquilino">Inquilino</option>
                </select>
                <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="entrada().estadoFisico"
                        (change)="setCampo('estadoFisico', $event)">
                  <option value="Vigente">Vigente</option>
                  <option value="Anulado">Anulado</option>
                </select>
              </div>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Fecha física / Fecha pago</label>
              <div class="grid grid-cols-2 gap-1.5">
                <input type="date" min="2026-01-01"
                       class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="entrada().fechaFisica"
                       (input)="setCampo('fechaFisica', $event)"/>
                <input type="date" min="2026-01-01"
                       class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="entrada().fechaPago"
                       (input)="setCampo('fechaPago', $event)"/>
              </div>
            </div>

            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Responsable histórico (código/etiqueta)</label>
              <input type="text" placeholder="Ej. SOCIO-SINT-01"
                     class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="entrada().responsableHistorico"
                     (input)="setCampo('responsableHistorico', $event)"/>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Puesto / Concepto</label>
              <div class="grid grid-cols-2 gap-1.5">
                <input type="text" placeholder="A-12"
                       class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="entrada().codigoPuesto"
                       (input)="setCampo('codigoPuesto', $event)"/>
                <input type="text" placeholder="Luz"
                       class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="entrada().concepto"
                       (input)="setCampo('concepto', $event)"/>
              </div>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Importe (S/) / Método</label>
              <div class="grid grid-cols-2 gap-1.5">
                <input type="number" min="0" step="0.01"
                       class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="entrada().importe"
                       (input)="setImporte($event)"/>
                <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="entrada().metodoPago"
                        (change)="setCampo('metodoPago', $event)">
                  <option value="Efectivo">Efectivo</option>
                  <option value="Transferencia">Transferencia</option>
                </select>
              </div>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Ref. RIB previa (si existe)</label>
              <input type="text" placeholder="Ej. RIB-2026-000120"
                     class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="entrada().referenciaRibPrevia"
                     (input)="setCampo('referenciaRibPrevia', $event)"/>
            </div>
          </div>

          <!-- Parámetros de verificación simulada para la clasificación -->
          <div class="mt-4 grid grid-cols-1 gap-3 rounded-xl border border-gray-100 bg-gray-50 p-3 sm:grid-cols-4 dark:border-gray-700 dark:bg-gray-800/60">
            <div>
              <label class="mb-1 block text-[11px] font-medium text-gray-500">Ocupación a la fecha física</label>
              <select class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="ocupacionSimulada()"
                      (change)="onOcupacionChange($event)">
                <option value="VALIDO">Válida (corresponde al responsable)</option>
                <option value="OTRO_OCUPANTE">Cambio de ocupante en esa fecha</option>
                <option value="AMBIGUO">Ocupación superpuesta / ambigua</option>
                <option value="SIN_VALIDACION">Sin validación</option>
              </select>
            </div>
            <div>
              <label class="mb-1 block text-[11px] font-medium text-gray-500">Deuda existente pendiente (S/)</label>
              <input type="number" min="0" step="0.01"
                     class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="deudaPendienteSimulada()"
                     (input)="setDeudaSimulada($event)"/>
            </div>
            <label class="flex items-center gap-2 pt-4 text-xs text-gray-600 dark:text-gray-300">
              <input type="checkbox"
                     [checked]="periodoCerradoSimulado()"
                     (change)="onCheckSignal(periodoCerradoSimulado, $event)"/>
              Período cerrado / arqueo
            </label>
            <label class="flex items-center gap-2 pt-4 text-xs text-gray-600 dark:text-gray-300">
              <input type="checkbox"
                     [checked]="soloMontoFechaSimulado()"
                     (change)="onCheckSignal(soloMontoFechaSimulado, $event)"/>
              Solo coincide monto + fecha
            </label>
          </div>

          <div class="mt-4 flex justify-end">
            <button type="button" (click)="ejecutarClasificacionPreview()"
                    class="rounded-lg bg-brand-500 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-600">
              Clasificar en vista previa (sin guardar en BD)
            </button>
          </div>
        </div>
      }

      <!-- Consulta sobre registros capturados en vista previa -->
      <div class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
        <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 class="text-sm font-bold text-gray-800 dark:text-white">
            Consulta y Resultados de Clasificación ({{ filtrados().length }})
          </h3>
          <div class="flex flex-wrap gap-2">
            <input type="text" placeholder="Buscar serie/número o RIB…"
                   class="h-8 rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroDoc()"
                   (input)="onInputSignal(filtroDoc, $event)"/>
            <input type="text" placeholder="Responsable, puesto o concepto…"
                   class="h-8 rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroTexto()"
                   (input)="onInputSignal(filtroTexto, $event)"/>
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full text-xs">
            <thead class="bg-gray-50 dark:bg-gray-700/50">
              <tr>
                <th class="px-3 py-2 text-left font-semibold text-gray-500">Documento</th>
                <th class="px-3 py-2 text-left font-semibold text-gray-500">Fecha física / Puesto</th>
                <th class="px-3 py-2 text-left font-semibold text-gray-500">Concepto / Responsable</th>
                <th class="px-3 py-2 text-right font-semibold text-gray-500">Importe</th>
                <th class="px-3 py-2 text-left font-semibold text-gray-500">Clasificación sugerida</th>
                <th class="px-3 py-2 text-left font-semibold text-gray-500">Sustento / Observación</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              @for (reg of filtrados(); track reg.id) {
                <tr>
                  <td class="px-3 py-2 font-mono font-bold text-gray-800 dark:text-white">
                    {{ reg.entrada.serie }}-{{ reg.entrada.numeroFisico }}
                    @if (reg.resultado.referenciaRibConservada) {
                      <p class="mt-0.5 font-sans text-[11px] font-normal text-blue-600 dark:text-blue-300">
                        RIB previa: {{ reg.resultado.referenciaRibConservada }}
                      </p>
                    }
                  </td>
                  <td class="px-3 py-2 text-gray-600 dark:text-gray-300">
                    <p>{{ reg.entrada.fechaFisica }} ({{ reg.entrada.estadoFisico }})</p>
                    <p class="text-[11px] text-gray-400">Puesto {{ reg.entrada.codigoPuesto || '—' }}</p>
                  </td>
                  <td class="px-3 py-2 text-gray-700 dark:text-gray-200">
                    <p class="font-medium">{{ reg.entrada.concepto || '—' }}</p>
                    <p class="text-[11px] text-gray-400">{{ reg.entrada.responsableHistorico || '—' }}</p>
                  </td>
                  <td class="px-3 py-2 text-right font-bold text-gray-800 dark:text-white">
                    S/ {{ reg.entrada.importe.toFixed(2) }}
                  </td>
                  <td class="px-3 py-2">
                    <span class="inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                          [class]="badgeClase(reg)">
                      {{ reg.resultado.etiqueta }}
                    </span>
                  </td>
                  <td class="px-3 py-2 text-gray-600 dark:text-gray-300">
                    @for (m of reg.resultado.motivos; track m) {
                      <p>• {{ m }}</p>
                    }
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="6" class="py-10 text-center text-gray-400">
                    Sin simulaciones capturadas aún. Ninguna acción de esta vista modifica la base de datos.
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <!-- Nota de diseño futuro transaccional -->
      <div class="rounded-xl border border-gray-200 bg-gray-50 p-4 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-800/40 dark:text-gray-300">
        <strong>Diseño reservado para fase transaccional futura (deshabilitado en H1.1):</strong>
        clave única compuesta <code>(serie, numero_fisico_texto)</code> independiente de la serie RIB comercial, vínculo 1:1 opcional a <code>pagos.id</code> preservando el correlativo RIB ya emitido, bloqueo de reutilización para anulados y confirmación atómica únicamente tras aprobar cortes reales por talonario y saldos iniciales.
      </div>
    </div>
  `,
})
export class RecibosHistoricosPreviewComponent {
  readonly svc = inject(RecibosHistoricosPreviewService);

  readonly corteSerie = signal('001');
  readonly corteFecha = signal('');
  readonly filtroDoc = signal('');
  readonly filtroTexto = signal('');
  readonly errorForm = signal<string | null>(null);

  readonly ocupacionSimulada = signal<EstadoOcupacionFecha>('VALIDO');
  readonly deudaPendienteSimulada = signal<number>(0);
  readonly periodoCerradoSimulado = signal<boolean>(false);
  readonly soloMontoFechaSimulado = signal<boolean>(false);

  readonly entrada = signal<EntradaReciboHistorico>({
    serie: '001',
    numeroFisico: '000145',
    tipoPersona: 'socio',
    fechaFisica: '2026-03-15',
    fechaPago: '2026-03-15',
    periodoAnio: 2026,
    periodoMes: 3,
    responsableHistorico: 'PAGADOR-SINTETICO',
    codigoPuesto: 'A-12',
    concepto: 'Gastos Administrativos',
    importe: 50,
    metodoPago: 'Efectivo',
    estadoFisico: 'Vigente',
    referenciaRibPrevia: '',
  });

  readonly filtrados = computed(() =>
    this.svc.buscarEnVistaPrevia(this.filtroDoc(), this.filtroTexto()),
  );

  toggleCarga(ev: Event): void {
    this.svc.setCargaHabilitada((ev.target as HTMLInputElement).checked);
  }

  onInputSignal(target: WritableSignal<string>, ev: Event): void {
    target.set((ev.target as HTMLInputElement).value);
  }

  onCheckSignal(target: WritableSignal<boolean>, ev: Event): void {
    target.set((ev.target as HTMLInputElement).checked);
  }

  onOcupacionChange(ev: Event): void {
    this.ocupacionSimulada.set((ev.target as HTMLSelectElement).value as EstadoOcupacionFecha);
  }

  guardarCorteTalonario(): void {
    this.svc.configurarCorteTalonario(this.corteSerie(), this.corteFecha() || null);
  }

  setCampo<K extends keyof EntradaReciboHistorico>(campo: K, ev: Event): void {
    const val = (ev.target as HTMLInputElement | HTMLSelectElement).value as EntradaReciboHistorico[K];
    this.entrada.update(e => ({ ...e, [campo]: val }));
  }

  setImporte(ev: Event): void {
    const v = parseFloat((ev.target as HTMLInputElement).value);
    this.entrada.update(e => ({ ...e, importe: Number.isNaN(v) || v < 0 ? 0 : Math.round(v * 100) / 100 }));
  }

  setDeudaSimulada(ev: Event): void {
    const v = parseFloat((ev.target as HTMLInputElement).value);
    this.deudaPendienteSimulada.set(Number.isNaN(v) || v < 0 ? 0 : Math.round(v * 100) / 100);
  }

  ejecutarClasificacionPreview(): void {
    this.errorForm.set(null);
    try {
      this.svc.simularCaptura(this.entrada(), {
        ocupanteVigenteEnFecha: this.ocupacionSimulada(),
        deudaExistentePendiente: this.deudaPendienteSimulada(),
        periodoCerrado: this.periodoCerradoSimulado(),
        coincidenciaSoloMontoYFecha: this.soloMontoFechaSimulado(),
      });
    } catch (e: unknown) {
      this.errorForm.set(e instanceof Error ? e.message : 'No se pudo ejecutar la simulación.');
    }
  }

  badgeClase(reg: RegistroPreviewHistorico): string {
    switch (reg.resultado.clasificacion) {
      case 'VINCULAR_PAGO_EXISTENTE':
        return 'bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-300';
      case 'APLICAR_DEUDA_EXISTENTE':
        return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300';
      case 'CREAR_CARGO_Y_PAGO_VALIDADO':
        return 'bg-purple-100 text-purple-800 dark:bg-purple-900/40 dark:text-purple-300';
      default:
        return 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300';
    }
  }
}

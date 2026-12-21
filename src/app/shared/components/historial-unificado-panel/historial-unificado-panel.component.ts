import { CommonModule, DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { RouterModule } from '@angular/router';
import {
  CONTADORES_VACIOS,
  ContadoresHistorialUnificado,
  FiltroOrigenHistorial,
  RegistroHistorialUnificado,
  claseBadgeEstadoHistorial,
  etiquetaAtribucionHistorial,
  etiquetaEstadoHistorial,
} from '../../../core/services/historial-unificado.service';
import { FormatoImpresion, PdfGeneratorService } from '../../../core/services/pdf-generator.service';

export interface AccionReciboErp {
  origenId: number;
  formato: FormatoImpresion;
}

export const LEYENDA_COPIA_HISTORICA = 'COPIA DE REGISTRO HISTÓRICO — NO ES RECIBO DIGITAL';

@Component({
  selector: 'app-historial-unificado-panel',
  standalone: true,
  imports: [CommonModule, DatePipe, RouterModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="space-y-3">
      <!-- Contadores diferenciados y filtros -->
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filtrar origen del historial">
          <button type="button"
                  (click)="filtroChange.emit('todos')"
                  [class]="filtro() === 'todos'
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-700'"
                  class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition">
            Todos
            <span class="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                  [class]="filtro() === 'todos' ? 'bg-white/20 text-white' : 'bg-gray-100 text-gray-700 dark:bg-gray-700 dark:text-gray-200'">
              {{ contadores().total }}
            </span>
          </button>

          <button type="button"
                  (click)="filtroChange.emit('erp')"
                  [class]="filtro() === 'erp'
                    ? 'bg-brand-600 text-white border-brand-600'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-700'"
                  class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition">
            Pagos ERP
            <span class="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                  [class]="filtro() === 'erp' ? 'bg-white/20 text-white' : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300'">
              {{ contadores().erp_total }}
            </span>
          </button>

          <button type="button"
                  (click)="filtroChange.emit('historico')"
                  [class]="filtro() === 'historico'
                    ? 'bg-amber-600 text-white border-amber-600'
                    : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-600 dark:hover:bg-gray-700'"
                  class="inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition">
            Históricos
            <span class="rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                  [class]="filtro() === 'historico' ? 'bg-white/20 text-white' : 'bg-amber-50 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'">
              {{ contadores().historicos_total }}
            </span>
          </button>
        </div>

        <div class="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
          <span class="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300">
            ERP vigentes: {{ contadores().erp_vigentes }}
          </span>
          <span class="inline-flex items-center gap-1 rounded-md bg-red-50 px-2 py-0.5 font-medium text-red-700 dark:bg-red-900/30 dark:text-red-300">
            ERP anulados: {{ contadores().erp_anulados }}
          </span>
          <span class="inline-flex items-center gap-1 rounded-md bg-amber-50 px-2 py-0.5 font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
            Históricos: {{ contadores().historicos_total }}
          </span>
          <button type="button"
                  (click)="recargar.emit()"
                  [disabled]="loading()"
                  title="Actualizar historial unificado"
                  class="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700">
            ↻ Actualizar
          </button>
        </div>
      </div>

      @if (mostrarRealtime() && !loading() && !error()) {
        <div class="flex items-center gap-1.5 text-xs text-gray-400 dark:text-gray-500">
          <span class="inline-block h-2 w-2 rounded-full bg-green-400 animate-pulse"></span>
          Actualización en tiempo real activa
        </div>
      }

      @if (loading()) {
        <div class="py-12 flex items-center justify-center gap-3 text-sm text-gray-400 dark:text-gray-500">
          <span class="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-t-transparent animate-spin"></span>
          Cargando historial unificado...
        </div>
      } @else if (error()) {
        <div class="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm">
          {{ error() }}
        </div>
      } @else if (registros().length === 0) {
        <div class="py-14 flex flex-col items-center text-center text-gray-500 dark:text-gray-400">
          <svg class="h-11 w-11 mb-3 opacity-30" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
          </svg>
          <p class="font-medium text-gray-700 dark:text-gray-300">Sin registros para este filtro</p>
          <p class="text-xs mt-1">
            @if (filtro() === 'historico') {
              Esta persona no tiene recibos físicos históricos registrados.
            } @else if (filtro() === 'erp') {
              Esta persona no tiene pagos ERP registrados.
            } @else {
              Los pagos ERP y recibos físicos históricos aparecerán aquí.
            }
          </p>
        </div>
      } @else {
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="bg-gray-50 dark:bg-gray-900/50 text-gray-600 dark:text-gray-400 uppercase text-xs">
              <tr>
                <th class="px-3 py-2.5 text-left font-medium">Fecha</th>
                <th class="px-3 py-2.5 text-left font-medium">Origen</th>
                <th class="px-3 py-2.5 text-left font-medium">Documento / Estado</th>
                <th class="px-3 py-2.5 text-right font-medium">Importe</th>
                <th class="px-3 py-2.5 text-center font-medium">Método</th>
                <th class="px-3 py-2.5 text-center font-medium">Conceptos</th>
                <th class="px-3 py-2.5 text-right font-medium">Acciones</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              @for (r of registros(); track r.uid) {
                <tr class="transition"
                    [ngClass]="r.anulado
                      ? 'bg-red-50/40 dark:bg-red-900/10 opacity-80'
                      : r.origen === 'HISTORICO'
                        ? 'bg-amber-50/30 dark:bg-amber-900/10 hover:bg-amber-50/60 dark:hover:bg-amber-900/20'
                        : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'">
                  <!-- Fecha -->
                  <td class="px-3 py-2.5 text-xs whitespace-nowrap"
                      [ngClass]="r.anulado ? 'text-gray-400 dark:text-gray-500' : 'text-gray-600 dark:text-gray-400'">
                    <div>{{ r.fecha_efectiva | date:'dd/MM/yyyy' }}</div>
                    @if (r.origen === 'HISTORICO' && r.talonario_codigo) {
                      <div class="text-[10px] text-amber-700 dark:text-amber-400 font-mono">{{ r.talonario_codigo }}</div>
                    }
                  </td>

                  <!-- Origen -->
                  <td class="px-3 py-2.5 whitespace-nowrap">
                    @if (r.origen === 'ERP') {
                      <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-brand-50 text-brand-700 dark:bg-brand-900/30 dark:text-brand-300">
                        ERP
                      </span>
                    } @else {
                      <span class="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        Histórico
                      </span>
                    }
                  </td>

                  <!-- Documento / Estado -->
                  <td class="px-3 py-2.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="font-mono text-xs whitespace-nowrap font-medium"
                            [ngClass]="r.anulado
                              ? 'line-through text-gray-400 dark:text-gray-500'
                              : r.origen === 'HISTORICO'
                                ? 'text-amber-800 dark:text-amber-300'
                                : 'text-brand-600 dark:text-brand-400'">
                        {{ r.documento_codigo }}
                      </span>
                      <span class="inline-flex items-center rounded-full px-1.5 py-0.5 text-[10px] font-semibold"
                            [ngClass]="claseBadgeEstado(r.estado, r.origen)">
                        {{ etiquetaEstado(r.estado, r.origen) }}
                      </span>
                    </div>
                    <div class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                      @if (r.codigo_puesto) {
                        <span>Puesto {{ r.codigo_puesto }}</span>
                      } @else if (r.atribucion_estado === 'SIN_PUESTO') {
                        <span class="font-medium text-amber-700 dark:text-amber-400">Atribución: SIN_PUESTO</span>
                      } @else if (r.atribucion_estado && r.atribucion_estado !== 'VERIFICADA') {
                        <span>{{ etiquetaAtribucion(r.atribucion_estado) }}</span>
                      }
                      @if (r.pago_erp_vinculado_codigo) {
                        <span class="text-sky-700 dark:text-sky-300">Vínculo ERP: {{ r.pago_erp_vinculado_codigo }}</span>
                      }
                      @if (r.anulado && r.motivo_anulacion) {
                        <span class="text-red-600 dark:text-red-400">· {{ r.motivo_anulacion }}</span>
                      }
                    </div>
                  </td>

                  <!-- Importe -->
                  <td class="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap"
                      [ngClass]="r.anulado
                        ? 'line-through text-gray-400 dark:text-gray-500'
                        : 'text-gray-900 dark:text-white'">
                    S/ {{ r.importe.toFixed(2) }}
                    @if (r.origen === 'ERP' && r.monto_saldo_favor_aplicado > 0 && !r.anulado) {
                      <div class="text-[10px] font-normal text-purple-600 dark:text-purple-300">
                        + S/ {{ r.monto_saldo_favor_aplicado.toFixed(2) }} saldo favor
                      </div>
                    }
                  </td>

                  <!-- Método -->
                  <td class="px-3 py-2.5 text-center whitespace-nowrap">
                    @if (r.anulado) {
                      <span class="text-xs text-gray-400 dark:text-gray-500">—</span>
                    } @else if (r.metodo_pago === 'Efectivo') {
                      <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300">
                        Efectivo
                      </span>
                    } @else if (r.metodo_pago === 'Transferencia') {
                      <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300">
                        Transferencia
                      </span>
                    } @else {
                      <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300">
                        {{ r.metodo_pago }}
                      </span>
                    }
                  </td>

                  <!-- Conceptos -->
                  <td class="px-3 py-2.5 text-center whitespace-nowrap">
                    <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs"
                          [ngClass]="r.anulado
                            ? 'bg-red-50 dark:bg-red-900/20 text-red-400 dark:text-red-500 line-through'
                            : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'">
                      {{ r.conceptos.length }} {{ r.conceptos.length === 1 ? 'concepto' : 'conceptos' }}
                    </span>
                  </td>

                  <!-- Acciones diferenciadas por origen -->
                  <td class="px-3 py-2.5 text-right whitespace-nowrap">
                    @if (r.origen === 'ERP') {
                      <div class="flex items-center justify-end gap-1">
                        @if (mostrarPdfErp()) {
                          <div class="inline-flex items-center rounded-lg border border-gray-200 dark:border-gray-600 shadow-xs overflow-hidden">
                            <button type="button"
                                    (click)="abrirReciboErp.emit({ origenId: r.origen_id, formato: 'A4' })"
                                    [disabled]="generandoPdfId() === r.origen_id"
                                    title="Abrir recibo PDF A4"
                                    class="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700/60 transition disabled:opacity-40 border-r border-gray-200 dark:border-gray-600">
                              <span>A4</span>
                            </button>
                            <button type="button"
                                    (click)="abrirReciboErp.emit({ origenId: r.origen_id, formato: 'TICKET_80MM' })"
                                    [disabled]="generandoPdfId() === r.origen_id"
                                    title="Abrir ticket térmico 80mm"
                                    class="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700/60 transition disabled:opacity-40">
                              <span>Ticket</span>
                            </button>
                          </div>
                        }

                        @if (puedeEditarErp() && !r.anulado) {
                          <button type="button"
                                  (click)="editarPagoErp.emit(r.origen_id)"
                                  title="Corregir datos del recibo ERP"
                                  class="inline-flex items-center px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition text-xs">
                            Editar
                          </button>
                        }

                        @if (puedeAnularErp() && !r.anulado) {
                          <button type="button"
                                  (click)="anularPagoErp.emit(r.origen_id)"
                                  title="Anular recibo ERP"
                                  class="inline-flex items-center px-2 py-1.5 rounded-lg border border-red-200 dark:border-red-800 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 hover:border-red-400 transition text-xs">
                            Anular
                          </button>
                        }
                      </div>
                    } @else {
                      <!-- Histórico: solo acciones documentales, NUNCA anular/editar/cobrar -->
                      <div class="flex items-center justify-end gap-1">
                        <button type="button"
                                (click)="verDetalleHistorico(r)"
                                class="inline-flex items-center px-2 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/30 transition text-xs font-medium">
                          Ver detalle
                        </button>
                        <button type="button"
                                (click)="imprimirCopiaHistorica(r)"
                                [disabled]="imprimiendoHistoricoId() === r.origen_id"
                                title="Imprimir copia de registro histórico"
                                class="inline-flex items-center px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition text-xs disabled:opacity-40">
                          {{ imprimiendoHistoricoId() === r.origen_id ? 'Generando...' : 'Copia PDF' }}
                        </button>
                        <a [routerLink]="['/pagos/recibos-historicos']"
                           [queryParams]="{ reciboId: r.origen_id }"
                           title="Abrir en módulo de Recibos Históricos"
                           class="inline-flex items-center px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition text-xs">
                          Módulo
                        </a>
                      </div>
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>

        @if (totalFiltrado() > 0) {
          <div class="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-gray-100 pt-3 text-xs text-gray-600 dark:border-gray-700 dark:text-gray-400">
            <span>
              Mostrando {{ rangoDesde() }}–{{ rangoHasta() }} de {{ totalFiltrado() }} registros
            </span>
            <div class="flex items-center gap-1.5">
              <button type="button"
                      (click)="irPagina(pagina() - 1)"
                      [disabled]="pagina() <= 1 || loading()"
                      class="rounded-md border border-gray-200 bg-white px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700">
                Anterior
              </button>
              <span class="px-2 font-medium text-gray-700 dark:text-gray-300">
                Página {{ pagina() }} de {{ totalPaginas() }}
              </span>
              <button type="button"
                      (click)="irPagina(pagina() + 1)"
                      [disabled]="pagina() >= totalPaginas() || loading()"
                      class="rounded-md border border-gray-200 bg-white px-2.5 py-1 font-medium text-gray-700 hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700">
                Siguiente
              </button>
            </div>
          </div>
        }
      }
    </div>

    <!-- Modal de lectura de recibo físico histórico -->
    @if (detalleHistorico(); as dh) {
      <div class="fixed inset-0 z-[100000] flex items-center justify-center bg-black/55 p-4"
           (click)="cerrarDetalleHistorico()">
        <div class="w-full max-w-2xl rounded-2xl bg-white dark:bg-gray-800 shadow-2xl overflow-hidden"
             role="dialog" aria-modal="true"
             (click)="$event.stopPropagation()">
          <div class="border-b border-amber-200 bg-amber-50 px-5 py-3 dark:border-amber-800 dark:bg-amber-900/30">
            <p class="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">
              {{ leyendaCopia }}
            </p>
            <div class="mt-1 flex items-center justify-between gap-2">
              <h3 class="text-base font-bold text-gray-900 dark:text-white">
                {{ dh.documento_codigo }}
                @if (dh.talonario_codigo) {
                  <span class="ml-1 text-xs font-mono font-normal text-gray-600 dark:text-gray-300">({{ dh.talonario_codigo }})</span>
                }
              </h3>
              <button type="button" (click)="cerrarDetalleHistorico()"
                      aria-label="Cerrar detalle histórico"
                      class="rounded-lg border border-amber-300 dark:border-amber-700 px-2.5 py-1 text-xs font-semibold text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50">
                ✕
              </button>
            </div>
          </div>

          <div class="p-5 space-y-4 text-sm max-h-[70vh] overflow-y-auto">
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-3 text-xs">
              <div>
                <div class="text-gray-500 dark:text-gray-400">Fecha del recibo</div>
                <div class="font-semibold text-gray-900 dark:text-white">{{ dh.fecha_efectiva | date:'dd/MM/yyyy' }}</div>
              </div>
              <div>
                <div class="text-gray-500 dark:text-gray-400">Importe total</div>
                <div class="font-semibold font-mono text-gray-900 dark:text-white">S/ {{ dh.importe.toFixed(2) }}</div>
              </div>
              <div>
                <div class="text-gray-500 dark:text-gray-400">Método</div>
                <div class="font-semibold text-gray-900 dark:text-white">{{ dh.metodo_pago }}</div>
              </div>
              <div>
                <div class="text-gray-500 dark:text-gray-400">Estado documental</div>
                <span class="mt-0.5 inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold"
                      [ngClass]="claseBadgeEstado(dh.estado, 'HISTORICO')">
                  {{ etiquetaEstado(dh.estado, 'HISTORICO') }}
                </span>
              </div>
              <div>
                <div class="text-gray-500 dark:text-gray-400">Atribución histórica</div>
                <div class="font-semibold text-gray-900 dark:text-white">
                  @if (dh.codigo_puesto) {
                    {{ dh.codigo_puesto }}
                  } @else {
                    {{ etiquetaAtribucion(dh.atribucion_estado) }}
                  }
                </div>
              </div>
              <div>
                <div class="text-gray-500 dark:text-gray-400">Versión</div>
                <div class="font-semibold text-gray-900 dark:text-white">v{{ dh.version_actual }}</div>
              </div>
            </div>

            @if (dh.pago_erp_vinculado_codigo) {
              <div class="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-800 dark:border-sky-800 dark:bg-sky-900/30 dark:text-sky-200">
                Vinculado explícitamente al pago ERP <strong class="font-mono">{{ dh.pago_erp_vinculado_codigo }}</strong> (sin duplicar ingreso financiero).
              </div>
            }

            <div>
              <h4 class="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-2">
                Detalle de conceptos
              </h4>
              <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                <table class="w-full text-xs">
                  <thead class="bg-gray-50 dark:bg-gray-900/50 text-gray-600 dark:text-gray-400">
                    <tr>
                      <th class="px-3 py-2 text-left font-medium">Concepto</th>
                      <th class="px-3 py-2 text-left font-medium">Período</th>
                      <th class="px-3 py-2 text-left font-medium">Método</th>
                      <th class="px-3 py-2 text-right font-medium">Monto</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                    @for (c of dh.conceptos; track $index) {
                      <tr>
                        <td class="px-3 py-2 text-gray-900 dark:text-white">{{ c.concepto }}</td>
                        <td class="px-3 py-2 text-gray-600 dark:text-gray-400">
                          {{ c.periodo_anio && c.periodo_mes ? (c.periodo_anio + '/' + (c.periodo_mes < 10 ? '0' + c.periodo_mes : c.periodo_mes)) : '—' }}
                        </td>
                        <td class="px-3 py-2 text-gray-600 dark:text-gray-400">{{ c.metodo_pago || dh.metodo_pago }}</td>
                        <td class="px-3 py-2 text-right font-mono font-semibold text-gray-900 dark:text-white">S/ {{ c.monto.toFixed(2) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>

            @if (dh.observacion || dh.fuente_documento) {
              <div class="space-y-1 text-xs text-gray-600 dark:text-gray-400">
                @if (dh.fuente_documento) {
                  <div><strong>Fuente:</strong> {{ dh.fuente_documento }}</div>
                }
                @if (dh.observacion) {
                  <div><strong>Observación:</strong> {{ dh.observacion }}</div>
                }
              </div>
            }

            <div class="flex flex-wrap justify-end gap-2 pt-2 border-t border-gray-200 dark:border-gray-700">
              <button type="button" (click)="imprimirCopiaHistorica(dh)"
                      [disabled]="imprimiendoHistoricoId() === dh.origen_id"
                      class="rounded-lg bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                Imprimir Copia PDF
              </button>
              <a [routerLink]="['/pagos/recibos-historicos']"
                 [queryParams]="{ reciboId: dh.origen_id }"
                 (click)="cerrarDetalleHistorico()"
                 class="rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700">
                Abrir en Recibos Históricos
              </a>
              <button type="button" (click)="cerrarDetalleHistorico()"
                      class="rounded-lg border border-gray-300 dark:border-gray-600 px-3 py-2 text-xs font-semibold text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700">
                Cerrar
              </button>
            </div>
          </div>
        </div>
      </div>
    }
  `,
})
export class HistorialUnificadoPanelComponent {
  private readonly pdfSvc = inject(PdfGeneratorService);

  readonly registros = input<RegistroHistorialUnificado[]>([]);
  readonly contadores = input<ContadoresHistorialUnificado>(CONTADORES_VACIOS);
  readonly loading = input<boolean>(false);
  readonly error = input<string | null>(null);
  readonly filtro = input<FiltroOrigenHistorial>('todos');
  readonly pagina = input<number>(1);
  readonly tamanoPagina = input<number>(50);
  readonly puedeAnularErp = input<boolean>(false);
  readonly puedeEditarErp = input<boolean>(false);
  readonly mostrarPdfErp = input<boolean>(true);
  readonly generandoPdfId = input<number | null>(null);
  readonly formatoGenerandoId = input<FormatoImpresion | null>(null);
  readonly mostrarRealtime = input<boolean>(false);

  readonly filtroChange = output<FiltroOrigenHistorial>();
  readonly paginaChange = output<number>();
  readonly recargar = output<void>();
  readonly abrirReciboErp = output<AccionReciboErp>();
  readonly anularPagoErp = output<number>();
  readonly editarPagoErp = output<number>();

  readonly totalFiltrado = computed(() => {
    const c = this.contadores();
    const f = this.filtro();
    if (f === 'erp') return c.erp_total;
    if (f === 'historico') return c.historicos_total;
    return c.total;
  });

  readonly totalPaginas = computed(() =>
    Math.max(1, Math.ceil(this.totalFiltrado() / Math.max(1, this.tamanoPagina()))),
  );

  readonly rangoDesde = computed(() => {
    if (this.totalFiltrado() === 0 || this.registros().length === 0) return 0;
    return (Math.max(1, this.pagina()) - 1) * Math.max(1, this.tamanoPagina()) + 1;
  });

  readonly rangoHasta = computed(() => {
    if (this.rangoDesde() === 0) return 0;
    return Math.min(this.totalFiltrado(), this.rangoDesde() + this.registros().length - 1);
  });

  irPagina(nueva: number): void {
    const p = Math.max(1, Math.min(nueva, this.totalPaginas()));
    if (p !== this.pagina()) {
      this.paginaChange.emit(p);
    }
  }

  readonly detalleHistorico = signal<RegistroHistorialUnificado | null>(null);
  readonly imprimiendoHistoricoId = signal<number | null>(null);
  readonly leyendaCopia = LEYENDA_COPIA_HISTORICA;

  protected readonly etiquetaEstado = etiquetaEstadoHistorial;
  protected readonly claseBadgeEstado = claseBadgeEstadoHistorial;
  protected readonly etiquetaAtribucion = etiquetaAtribucionHistorial;

  verDetalleHistorico(reg: RegistroHistorialUnificado): void {
    this.detalleHistorico.set(reg);
  }

  cerrarDetalleHistorico(): void {
    this.detalleHistorico.set(null);
  }

  async imprimirCopiaHistorica(reg: RegistroHistorialUnificado): Promise<void> {
    if (this.imprimiendoHistoricoId() === reg.origen_id) return;
    this.imprimiendoHistoricoId.set(reg.origen_id);
    try {
      await this.pdfSvc.generarCopiaHistoricaYAbrir(reg);
    } finally {
      this.imprimiendoHistoricoId.set(null);
    }
  }
}

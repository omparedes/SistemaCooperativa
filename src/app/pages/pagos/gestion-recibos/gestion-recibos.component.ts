import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { AuthService } from '../../../core/services/auth.service';
import {
  ConceptoOpcion,
  DeudaElegibleRedistribucion,
  FiltrosRecibos,
  GestionRecibosService,
  ReciboEmitidoItem,
  ReciboHistorialEvento,
} from '../../../core/services/gestion-recibos.service';
import { FormatoImpresion, PdfGeneratorService, ReciboDatos } from '../../../core/services/pdf-generator.service';
import { clasificarErrorConsulta, mensajeAmigable } from '../../../shared/utils/errores';
import { fechaALimaISO, formatearFechaTicketLima, hoyLimaISO } from '../../../shared/utils/fecha-lima.util';

export type EstadoConsultaRecibos =
  | 'sin_buscar'
  | 'consultando'
  | 'con_resultados'
  | 'sin_coincidencias'
  | 'filtros_invalidos'
  | 'timeout'
  | 'error_conexion'
  | 'error_autorizacion'
  | 'error_servidor';

export function rangoInicialRecibosLima(ahora: Date = new Date()): { fecha_desde: string; fecha_hasta: string } {
  const hasta = hoyLimaISO(ahora);
  const [y, m, d] = hasta.split('-').map(Number);
  const baseUtc = new Date(Date.UTC(y, m - 1, d));
  baseUtc.setUTCDate(baseUtc.getUTCDate() - 6);
  const desde = baseUtc.toISOString().slice(0, 10);
  return { fecha_desde: desde, fecha_hasta: hasta };
}

const MESES = ['', 'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Set', 'Oct', 'Nov', 'Dic'];

function formatSoles(n: number): string {
  return `S/ ${Number(n ?? 0).toFixed(2)}`;
}

function formatPeriodo(anio: number, mes: number): string {
  return `${MESES[mes] ?? mes}-${anio}`;
}

@Component({
  selector: 'app-gestion-recibos',
  standalone: true,
  imports: [],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="mx-auto max-w-7xl space-y-5 p-4 md:p-6">

      <!-- Cabecera y separación explícita de dominios -->
      <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 class="text-2xl font-bold text-gray-800 dark:text-white">Gestión de Recibos Emitidos</h2>
          <p class="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Búsqueda, historial de versiones, reimpresión de copias, corrección de datos y redistribución de conceptos.
          </p>
        </div>
        <span class="inline-flex items-center rounded-full border border-brand-200 bg-brand-50 px-3 py-1 text-xs font-medium text-brand-700 dark:border-brand-800 dark:bg-brand-900/30 dark:text-brand-300">
          Solo cobranza RIB emitida (separado de Caja Rápida e Histórico físico)
        </span>
      </div>

      <!-- Filtros -->
      <div class="rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
        <div class="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Código RIB / Comprobante</label>
            <input type="text" placeholder="RIB-2026-… o ref."
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtros().codigo"
                   (input)="actualizarFiltro('codigo', $event)"
                   (keydown.enter)="buscar()"/>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Pagador (nombre o DNI)</label>
            <input type="text" placeholder="Apellidos o DNI"
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtros().pagador"
                   (input)="actualizarFiltro('pagador', $event)"
                   (keydown.enter)="buscar()"/>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Puesto</label>
            <input type="text" placeholder="Ej. A-12"
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtros().puesto"
                   (input)="actualizarFiltro('puesto', $event)"
                   (keydown.enter)="buscar()"/>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Estado</label>
            <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    [value]="filtros().estado"
                    (change)="actualizarFiltro('estado', $event)">
              <option value="todos">Todos</option>
              <option value="vigentes">Solo vigentes</option>
              <option value="anulados">Solo anulados</option>
            </select>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Filtrar por fecha de</label>
            <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    [value]="filtros().tipo_fecha"
                    (change)="actualizarFiltro('tipo_fecha', $event)">
              <option value="pago">Fecha efectiva de pago</option>
              <option value="emision">Fecha de emisión/registro</option>
            </select>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Desde (Lima)</label>
            <input type="date"
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtros().fecha_desde"
                   (input)="actualizarFiltro('fecha_desde', $event)"/>
          </div>
          <div>
            <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Hasta (Lima)</label>
            <input type="date"
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtros().fecha_hasta"
                   (input)="actualizarFiltro('fecha_hasta', $event)"/>
          </div>
          <div class="grid grid-cols-2 gap-2">
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Método</label>
              <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtros().metodo"
                      (change)="actualizarFiltro('metodo', $event)">
                <option value="">Todos</option>
                <option value="Efectivo">Efectivo</option>
                <option value="Transferencia">Transferencia</option>
              </select>
            </div>
            <div>
              <label class="mb-1 block text-xs font-medium text-gray-500 dark:text-gray-400">Concepto</label>
              <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtros().concepto_id ?? ''"
                      (change)="actualizarConcepto($event)">
                <option value="">Todos</option>
                @for (c of conceptos(); track c.id) {
                  <option [value]="c.id">{{ c.nombre }}</option>
                }
              </select>
            </div>
          </div>
        </div>

        <div class="mt-4 flex flex-wrap items-center justify-between gap-2">
          <p class="text-xs text-gray-400">
            Mostrando hasta 100 comprobantes ordenados por fecha efectiva descendente.
          </p>
          <div class="flex gap-2">
            <button type="button" (click)="limpiarFiltros()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Limpiar
            </button>
            <button type="button" (click)="buscar()" [disabled]="cargando()"
                    class="rounded-lg bg-brand-500 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-600 disabled:opacity-60">
              @if (cargando()) { Buscando… } @else { Buscar recibos }
            </button>
          </div>
        </div>
      </div>

      @if (errorGeneral()) {
        <div class="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-900/30 dark:text-red-300">
          {{ errorGeneral() }}
        </div>
      }

      @if (mensajeExito()) {
        <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-300">
          <span>{{ mensajeExito() }}</span>
          @if (reciboRectificadoReciente()) {
            <div class="flex gap-2">
              <button type="button" (click)="imprimirRecibo(reciboRectificadoReciente()!, 'TICKET_80MM', false)"
                      class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700">
                Imprimir 80 mm rectificado
              </button>
              <button type="button" (click)="imprimirRecibo(reciboRectificadoReciente()!, 'A4', false)"
                      class="rounded-lg border border-emerald-600 px-3 py-1.5 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:text-emerald-300">
                Ver A4 rectificado
              </button>
            </div>
          }
        </div>
      }

      <!-- Tabla -->
      <div class="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-dark">
        <div class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead class="bg-gray-50 dark:bg-gray-700/50">
              <tr>
                <th class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">RIB / Versión</th>
                <th class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Fechas (Lima)</th>
                <th class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Pagador / Puesto</th>
                <th class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Método / Ref.</th>
                <th class="px-4 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Importes</th>
                <th class="px-4 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Conceptos aplicados</th>
                <th class="px-4 py-3 text-center text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Acciones</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
              @for (item of recibos(); track item.id) {
                <tr [class]="item.anulado ? 'bg-gray-50/80 opacity-70 dark:bg-gray-800/40' : 'bg-white dark:bg-gray-800'">
                  <td class="px-4 py-3 align-top">
                    @if (item.documento_visible) {
                      <p class="font-mono text-xs font-bold text-emerald-700 dark:text-emerald-400">{{ item.documento_visible }}</p>
                      <p class="font-mono text-[10px] text-gray-500 dark:text-gray-400">{{ item.codigo_transaccion }}</p>
                    } @else {
                      <p class="font-mono text-xs font-bold text-gray-800 dark:text-white">{{ item.codigo_transaccion }}</p>
                    }
                    <div class="mt-1 flex flex-wrap gap-1">
                      <span class="rounded bg-gray-100 px-1.5 py-0.5 text-[11px] font-medium text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                        v{{ item.version_actual }}
                      </span>
                      @if (item.anulado) {
                        <span class="rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700 dark:bg-red-900/40 dark:text-red-300">
                          ANULADO
                        </span>
                      } @else if (item.tiene_ajuste_caja) {
                        <span class="rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                          Arqueo ajustado
                        </span>
                      }
                      @if (item.requiere_revision) {
                        <span class="rounded bg-purple-100 px-1.5 py-0.5 text-[11px] font-semibold text-purple-700 dark:bg-purple-900/40 dark:text-purple-300">
                          Saldo en revisión
                        </span>
                      }
                    </div>
                  </td>
                  <td class="px-4 py-3 align-top text-xs text-gray-600 dark:text-gray-300">
                    <p><span class="text-gray-400">Pago:</span> {{ formatFechaHoraLima(item.fecha_pago) }}</p>
                    <p class="mt-0.5 text-[11px] text-gray-400">Emitido: {{ formatFechaHoraLima(item.created_at) }}</p>
                  </td>
                  <td class="px-4 py-3 align-top">
                    <p class="text-xs font-semibold text-gray-800 dark:text-white">{{ item.nombre_pagador }}</p>
                    <p class="text-[11px] text-gray-400">DNI {{ item.dni_pagador }} · Puesto {{ item.codigo_puesto }}</p>
                  </td>
                  <td class="px-4 py-3 align-top text-xs">
                    <span class="rounded-full px-2 py-0.5 text-[11px] font-medium"
                          [class]="item.metodo_pago === 'Efectivo'
                            ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                            : 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400'">
                      {{ item.metodo_pago }}
                    </span>
                    @if (item.comprobante) {
                      <p class="mt-1 text-[11px] text-gray-500 dark:text-gray-400">Ref: {{ item.comprobante }}</p>
                    }
                  </td>
                  <td class="px-4 py-3 align-top text-right text-xs">
                    <p class="font-bold text-gray-800 dark:text-white">{{ formatSoles(item.monto_total) }}</p>
                    <p class="text-[11px] text-gray-500 dark:text-gray-400">
                      Vigente: {{ formatSoles(item.ingreso_vigente ?? (item.anulado ? 0 : item.monto_total)) }}
                    </p>
                    @if (item.trazabilidad_detalle === 'INDETERMINADA' || item.total_aplicado === null) {
                      <span class="mt-0.5 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300">
                        Detalle en revisión
                      </span>
                    } @else {
                      @if ((item.saldo_utilizado ?? 0) > 0) {
                        <p class="text-[11px] text-emerald-600 dark:text-emerald-400">+Saldo {{ formatSoles(item.saldo_utilizado ?? 0) }}</p>
                      }
                      <p class="text-[11px] text-gray-400">Aplicado: {{ formatSoles(item.total_aplicado ?? 0) }}</p>
                    }
                  </td>
                  <td class="px-4 py-3 align-top">
                    <div class="flex flex-wrap gap-1">
                      @for (lin of item.detalle; track lin.detalle_id) {
                        <span class="rounded border border-gray-200 bg-gray-50 px-1.5 py-0.5 text-[11px] text-gray-700 dark:border-gray-600 dark:bg-gray-700 dark:text-gray-200">
                          {{ lin.concepto }} ({{ formatPeriodo(lin.periodo_anio, lin.periodo_mes) }}): {{ formatSoles(lin.monto_aplicado) }}
                        </span>
                      } @empty {
                        <span class="text-xs italic text-gray-400">Sin detalle aplicado</span>
                      }
                    </div>
                  </td>
                  <td class="px-4 py-3 align-top">
                    <div class="flex flex-wrap justify-center gap-1.5">
                      <button type="button" (click)="abrirHistorial(item)"
                              class="rounded-md border border-gray-300 px-2.5 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-700">
                        Historial
                      </button>
                      @if (!item.anulado) {
                        <button type="button" (click)="imprimirRecibo(item, 'TICKET_80MM', true)"
                                class="rounded-md border border-emerald-300 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-900/20">
                          Copia 80mm
                        </button>
                        <button type="button" (click)="imprimirRecibo(item, 'A4', true)"
                                class="rounded-md border border-emerald-300 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-50 dark:border-emerald-700 dark:text-emerald-300 dark:hover:bg-emerald-900/20">
                          Copia A4
                        </button>
                        @if (authSvc.esAdmin()) {
                          <button type="button" (click)="abrirCorregir(item)"
                                  class="rounded-md border border-blue-300 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 dark:border-blue-700 dark:text-blue-300 dark:hover:bg-blue-900/20">
                            Corregir
                          </button>
                          @if (item.trazabilidad_detalle !== 'INDETERMINADA' && (item.total_aplicado ?? 0) > 0) {
                            <button type="button" (click)="abrirRedistribuir(item)"
                                    class="rounded-md border border-amber-300 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-50 dark:border-amber-700 dark:text-amber-300 dark:hover:bg-amber-900/20">
                              Redistribuir
                            </button>
                          }
                        }
                      }
                    </div>
                  </td>
                </tr>
              } @empty {
                <tr>
                  <td colspan="7" class="py-12 text-center text-sm text-gray-400">
                    @switch (estadoConsulta()) {
                      @case ('consultando') { Consultando recibos… }
                      @case ('sin_coincidencias') { No se encontraron recibos para los filtros indicados. }
                      @case ('sin_buscar') { Ingrese filtros y pulse Buscar recibos. }
                      @case ('filtros_invalidos') { Ajuste los filtros indicados para realizar la consulta. }
                      @default { No se pudo completar la consulta. Revise el aviso superior e intente nuevamente. }
                    }
                  </td>
                </tr>
              }
            </tbody>
          </table>
        </div>
      </div>

      <!-- MODAL HISTORIAL DE VERSIONES -->
      @if (modalHistorial()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div class="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-dark">
            <div class="mb-4 flex items-center justify-between">
              <div>
                <h3 class="text-base font-bold text-gray-800 dark:text-white">
                  Historial · {{ modalHistorial()!.codigo_transaccion }}
                </h3>
                <p class="text-xs text-gray-500">Versión vigente: v{{ modalHistorial()!.version_actual }}</p>
              </div>
              <button type="button" (click)="modalHistorial.set(null)"
                      class="rounded-lg border border-gray-300 px-3 py-1 text-xs text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300">
                Cerrar
              </button>
            </div>
            @if (cargandoHistorial()) {
              <p class="py-6 text-center text-sm text-gray-400">Cargando eventos…</p>
            } @else {
              <div class="space-y-3">
                @for (ev of historialEventos(); track ev.id) {
                  <div class="rounded-xl border border-gray-200 bg-gray-50 p-3 text-xs dark:border-gray-700 dark:bg-gray-800/60">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-bold text-gray-800 dark:text-white">
                        {{ ev.tipo_evento }} · v{{ ev.version_numero }}@if (ev.formato) { ({{ ev.formato }})}
                      </span>
                      <span class="text-gray-400">{{ formatFechaHoraLima(ev.created_at) }} · {{ ev.actor }}</span>
                    </div>
                    <p class="mt-1 text-gray-700 dark:text-gray-200">Motivo: {{ ev.motivo }}</p>
                    @if (ev.snapshot_antes || ev.snapshot_despues) {
                      <div class="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                        @if (ev.snapshot_antes) {
                          <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] text-gray-600 dark:bg-gray-900 dark:text-gray-300">Antes: {{ jsonPretty(ev.snapshot_antes) }}</pre>
                        }
                        @if (ev.snapshot_despues) {
                          <pre class="overflow-x-auto rounded bg-white p-2 text-[11px] text-gray-600 dark:bg-gray-900 dark:text-gray-300">Después: {{ jsonPretty(ev.snapshot_despues) }}</pre>
                        }
                      </div>
                    }
                  </div>
                } @empty {
                  <p class="py-6 text-center text-xs text-gray-400">
                    Versión original v1 sin correcciones ni reimpresiones registradas posteriormente.
                  </p>
                }
              </div>
            }
          </div>
        </div>
      }

      <!-- MODAL CORREGIR DATOS DEL RECIBO -->
      @if (modalCorregir()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div class="w-full max-w-lg rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-dark">
            <h3 class="text-base font-bold text-gray-800 dark:text-white">
              Corregir recibo · {{ modalCorregir()!.codigo_transaccion }}
            </h3>
            <p class="mt-1 text-xs text-gray-500">
              Conserva fecha de emisión original, correlativo RIB, importe cobrado ({{ formatSoles(modalCorregir()!.monto_total) }}) y pagador.
            </p>

            @if (modalCorregir()!.tiene_ajuste_caja) {
              <div class="mt-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                Este día tiene ajuste de arqueo registrado: cambiar fecha o método será bloqueado por el servidor y debe derivarse a revisión.
              </div>
            }

            <div class="mt-3 rounded-lg border border-blue-200 bg-blue-50 p-2.5 text-xs text-blue-800 dark:border-blue-800 dark:bg-blue-900/20 dark:text-blue-200">
              Impacto en reportes: actualiza el libro por día efectivo ({{ correccionForm().fecha_pago_ymd }}) y desglose Efectivo/Banco ({{ correccionForm().metodo_pago }}).
            </div>

            @if (errorModal()) {
              <p class="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/30 dark:text-red-400">
                {{ errorModal() }}
              </p>
            }

            <div class="mt-4 space-y-3">
              <div class="grid grid-cols-2 gap-3">
                <div>
                  <label class="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Fecha efectiva (Lima) *</label>
                  <input type="date" [max]="hoyLima"
                         class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="correccionForm().fecha_pago_ymd"
                         (input)="setCorregirCampo('fecha_pago_ymd', $event)"/>
                </div>
                <div>
                  <label class="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Método de pago *</label>
                  <select [disabled]="modalCorregir()!.monto_total === 0"
                          class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 disabled:opacity-60 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="correccionForm().metodo_pago"
                          (change)="setCorregirCampo('metodo_pago', $event)">
                    <option value="Efectivo">Efectivo</option>
                    <option value="Transferencia">Transferencia</option>
                  </select>
                </div>
              </div>

              <div>
                <label class="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">N.° operación / referencia bancaria</label>
                <input type="text" [disabled]="correccionForm().limpiar_comprobante"
                       class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="correccionForm().comprobante"
                       (input)="setCorregirCampo('comprobante', $event)"/>
                <label class="mt-1.5 flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                  <input type="checkbox"
                         [checked]="correccionForm().limpiar_comprobante"
                         (change)="toggleLimpiarComprobante($event)"/>
                  Limpiar comprobante/referencia obsoleta explícitamente
                </label>
              </div>

              <div>
                <label class="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Observación</label>
                <input type="text"
                       class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="correccionForm().observacion"
                       (input)="setCorregirCampo('observacion', $event)"/>
              </div>

              <div>
                <label class="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Motivo de corrección (mín. 5 caracteres) *</label>
                <textarea rows="2" placeholder="Ej. Se corrigió el método de pago de Efectivo a Transferencia según voucher"
                          class="w-full rounded-lg border border-gray-300 bg-gray-50 p-2.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="correccionForm().motivo"
                          (input)="setCorregirCampo('motivo', $event)"></textarea>
              </div>
            </div>

            <div class="mt-5 flex justify-end gap-2">
              <button type="button" (click)="cerrarModales()"
                      class="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300">
                Cancelar
              </button>
              <button type="button" (click)="guardarCorreccion()" [disabled]="guardando()"
                      class="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
                @if (guardando()) { Guardando… } @else { Guardar rectificación }
              </button>
            </div>
          </div>
        </div>
      }

      <!-- MODAL REDISTRIBUIR CONCEPTOS -->
      @if (modalRedistribuir()) {
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div class="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-dark">
            <div class="mb-3 flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 class="text-base font-bold text-gray-800 dark:text-white">
                  Redistribuir Conceptos · {{ modalRedistribuir()!.codigo_transaccion }}
                </h3>
                <p class="mt-0.5 text-xs text-gray-500">
                  Pagador: {{ modalRedistribuir()!.nombre_pagador }} · Total a conservar:
                  <strong>{{ formatSoles(modalRedistribuir()!.total_aplicado ?? 0) }}</strong>
                </p>
              </div>
              <span class="rounded-lg bg-amber-50 px-3 py-1 text-xs font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-200">
                Si falta un cargo o cambió pagador/importe, anular o regularizar aparte.
              </span>
            </div>

            @if (errorModal()) {
              <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/30 dark:text-red-400">
                {{ errorModal() }}
              </p>
            }

            @if (cargandoDeudas()) {
              <p class="py-8 text-center text-sm text-gray-400">Cargando deudas elegibles del pagador…</p>
            } @else {
              <div class="overflow-hidden rounded-xl border border-gray-200 dark:border-gray-700">
                <table class="w-full text-xs">
                  <thead class="bg-gray-50 dark:bg-gray-700/50">
                    <tr>
                      <th class="px-3 py-2 text-left font-semibold text-gray-500">Deuda / Período</th>
                      <th class="px-3 py-2 text-right font-semibold text-gray-500">Máx. disponible</th>
                      <th class="px-3 py-2 text-right font-semibold text-gray-500">Antes</th>
                      <th class="px-3 py-2 text-right font-semibold text-gray-500">Después (S/)</th>
                      <th class="px-3 py-2 text-right font-semibold text-gray-500">Variación</th>
                    </tr>
                  </thead>
                  <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                    @for (d of deudasRedistribucion(); track d.monto_id) {
                      <tr>
                        <td class="px-3 py-2">
                          <p class="font-semibold text-gray-800 dark:text-white">{{ d.concepto }}</p>
                          <p class="text-[11px] text-gray-400">
                            {{ formatPeriodo(d.periodo_anio, d.periodo_mes) }}@if (d.codigo_puesto) { · {{ d.codigo_puesto }}} · Orig: {{ formatSoles(d.monto_original) }}
                          </p>
                        </td>
                        <td class="px-3 py-2 text-right text-gray-600 dark:text-gray-300">{{ formatSoles(d.max_disponible) }}</td>
                        <td class="px-3 py-2 text-right font-medium text-gray-600 dark:text-gray-300">{{ formatSoles(d.aplicado_actual) }}</td>
                        <td class="px-3 py-2 text-right">
                          <input type="number" min="0" [attr.max]="d.max_disponible" step="0.01"
                                 class="w-24 rounded border border-gray-300 bg-white px-2 py-1 text-right font-bold text-brand-600 dark:border-gray-600 dark:bg-gray-700 dark:text-brand-300"
                                 [value]="getNuevoMontoRedist(d.monto_id)"
                                 (input)="setNuevoMontoRedist(d.monto_id, d.max_disponible, $event)"/>
                        </td>
                        <td class="px-3 py-2 text-right font-semibold"
                            [class]="(getNuevoMontoRedist(d.monto_id) - d.aplicado_actual) === 0
                              ? 'text-gray-400'
                              : (getNuevoMontoRedist(d.monto_id) - d.aplicado_actual) > 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-amber-600 dark:text-amber-400'">
                          {{ (getNuevoMontoRedist(d.monto_id) - d.aplicado_actual) >= 0 ? '+' : '' }}{{ formatSoles(getNuevoMontoRedist(d.monto_id) - d.aplicado_actual) }}
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>

              <div class="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border px-4 py-2.5 text-xs"
                   [class]="cuadreRedistribucionOk()
                     ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300'
                     : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-900/20 dark:text-red-300'">
                <span>
                  Suma asignada: <strong>{{ formatSoles(sumaRedistribucion()) }}</strong> /
                  Requerido: <strong>{{ formatSoles(modalRedistribuir()!.total_aplicado ?? 0) }}</strong>
                </span>
                <span>
                  @if (cuadreRedistribucionOk()) { Cuadre exacto ✓ } @else { Diferencia: {{ formatSoles(sumaRedistribucion() - (modalRedistribuir()!.total_aplicado ?? 0)) }} }
                </span>
              </div>

              <div class="mt-3">
                <label class="mb-1 block text-xs font-medium text-gray-700 dark:text-gray-300">Motivo de redistribución (mín. 5 caracteres) *</label>
                <textarea rows="2" placeholder="Ej. Reaplicación de pago registrado erróneamente en Luz hacia Agua del mismo puesto"
                          class="w-full rounded-lg border border-gray-300 bg-gray-50 p-2.5 text-sm text-gray-800 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="motivoRedistribucion()"
                          (input)="onMotivoRedistInput($event)"></textarea>
              </div>
            }

            <div class="mt-5 flex justify-end gap-2">
              <button type="button" (click)="cerrarModales()"
                      class="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300">
                Cancelar
              </button>
              <button type="button" (click)="guardarRedistribucion()"
                      [disabled]="guardando() || cargandoDeudas() || !cuadreRedistribucionOk()"
                      class="rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-50">
                @if (guardando()) { Guardando… } @else { Confirmar redistribución }
              </button>
            </div>
          </div>
        </div>
      }

    </div>
  `,
})
export class GestionRecibosComponent implements OnInit {
  private readonly svc = inject(GestionRecibosService);
  private readonly pdfService = inject(PdfGeneratorService);
  readonly authSvc = inject(AuthService);

  readonly formatSoles = formatSoles;
  readonly formatPeriodo = formatPeriodo;
  readonly formatFechaHoraLima = (s: string) => formatearFechaTicketLima(s);
  readonly hoyLima = hoyLimaISO();

  readonly conceptos = signal<ConceptoOpcion[]>([]);
  readonly recibos = signal<ReciboEmitidoItem[]>([]);
  readonly cargando = signal(false);
  readonly estadoConsulta = signal<EstadoConsultaRecibos>('sin_buscar');
  readonly guardando = signal(false);
  readonly errorGeneral = signal<string | null>(null);
  readonly errorModal = signal<string | null>(null);
  readonly mensajeExito = signal<string | null>(null);
  readonly reciboRectificadoReciente = signal<ReciboEmitidoItem | null>(null);

  readonly filtros = signal<FiltrosRecibos>({
    codigo: '',
    pagador: '',
    puesto: '',
    ...rangoInicialRecibosLima(),
    tipo_fecha: 'pago',
    metodo: '',
    concepto_id: null,
    estado: 'todos',
  });

  // Historial
  readonly modalHistorial = signal<ReciboEmitidoItem | null>(null);
  readonly historialEventos = signal<ReciboHistorialEvento[]>([]);
  readonly cargandoHistorial = signal(false);

  // Corrección datos
  readonly modalCorregir = signal<ReciboEmitidoItem | null>(null);
  readonly correccionForm = signal<{
    fecha_pago_ymd: string;
    metodo_pago: 'Efectivo' | 'Transferencia';
    comprobante: string;
    limpiar_comprobante: boolean;
    observacion: string;
    motivo: string;
  }>({
    fecha_pago_ymd: hoyLimaISO(),
    metodo_pago: 'Efectivo',
    comprobante: '',
    limpiar_comprobante: false,
    observacion: '',
    motivo: '',
  });
  readonly corregirIdempotencyKey = signal<string | null>(null);

  // Redistribución
  readonly modalRedistribuir = signal<ReciboEmitidoItem | null>(null);
  readonly cargandoDeudas = signal(false);
  readonly deudasRedistribucion = signal<DeudaElegibleRedistribucion[]>([]);
  readonly redistMap = signal<Map<number, number>>(new Map());
  readonly motivoRedistribucion = signal('');
  readonly redistIdempotencyKey = signal<string | null>(null);

  readonly sumaRedistribucion = computed(() => {
    let s = 0;
    for (const v of this.redistMap().values()) s += v;
    return Math.round(s * 100) / 100;
  });

  readonly cuadreRedistribucionOk = computed(() => {
    const r = this.modalRedistribuir();
    if (!r) return false;
    return this.sumaRedistribucion() > 0 && Math.abs(this.sumaRedistribucion() - (r.total_aplicado ?? 0)) < 0.005;
  });

  async ngOnInit(): Promise<void> {
    await Promise.all([this.cargarConceptos(), this.buscar()]);
  }

  private async cargarConceptos(): Promise<void> {
    try {
      this.conceptos.set(await this.svc.listarConceptos());
    } catch { /* non-critical */ }
  }

  private nuevoUuid(): string {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }

  actualizarFiltro<K extends keyof FiltrosRecibos>(campo: K, ev: Event): void {
    const val = (ev.target as HTMLInputElement | HTMLSelectElement).value as FiltrosRecibos[K];
    this.filtros.update(f => ({ ...f, [campo]: val }));
  }

  actualizarConcepto(ev: Event): void {
    const v = Number((ev.target as HTMLSelectElement).value);
    this.filtros.update(f => ({ ...f, concepto_id: v > 0 ? v : null }));
  }

  limpiarFiltros(): void {
    this.filtros.set({
      codigo: '',
      pagador: '',
      puesto: '',
      ...rangoInicialRecibosLima(),
      tipo_fecha: 'pago',
      metodo: '',
      concepto_id: null,
      estado: 'todos',
    });
    void this.buscar();
  }

  async buscar(): Promise<void> {
    const f = this.filtros();
    this.errorGeneral.set(null);

    if (f.fecha_desde && f.fecha_hasta && f.fecha_hasta < f.fecha_desde) {
      this.recibos.set([]);
      this.estadoConsulta.set('filtros_invalidos');
      this.errorGeneral.set('La fecha "Hasta" no puede ser menor que "Desde".');
      return;
    }

    const tieneFiltroEspecifico = Boolean(
      f.codigo.trim() || f.pagador.trim() || f.puesto.trim(),
    );
    if (!f.fecha_desde && !f.fecha_hasta && !tieneFiltroEspecifico) {
      this.recibos.set([]);
      this.estadoConsulta.set('filtros_invalidos');
      this.errorGeneral.set(
        'Indique un rango de fechas o un criterio específico (código RIB, comprobante, pagador o puesto) para consultar recibos antiguos.',
      );
      return;
    }

    this.cargando.set(true);
    this.estadoConsulta.set('consultando');
    try {
      const lista = await this.svc.buscarRecibos(f);
      this.recibos.set(lista);
      this.estadoConsulta.set(lista.length > 0 ? 'con_resultados' : 'sin_coincidencias');
    } catch (e: unknown) {
      this.recibos.set([]);
      const err = clasificarErrorConsulta(e, 'No se pudieron consultar los recibos.');
      this.estadoConsulta.set(err.tipo);
      this.errorGeneral.set(err.mensaje);
    } finally {
      this.cargando.set(false);
    }
  }

  async abrirHistorial(item: ReciboEmitidoItem): Promise<void> {
    this.modalHistorial.set(item);
    this.historialEventos.set([]);
    this.cargandoHistorial.set(true);
    try {
      this.historialEventos.set(await this.svc.obtenerHistorial(item.id));
    } catch (e: unknown) {
      this.errorGeneral.set(mensajeAmigable(e, 'No se pudo cargar el historial del recibo.'));
      this.modalHistorial.set(null);
    } finally {
      this.cargandoHistorial.set(false);
    }
  }

  jsonPretty(obj: Record<string, unknown>): string {
    return JSON.stringify(obj, null, 2);
  }

  async imprimirRecibo(
    item: ReciboEmitidoItem,
    formato: FormatoImpresion,
    esCopia: boolean,
  ): Promise<void> {
    this.errorGeneral.set(null);
    try {
      if (esCopia) {
        await this.svc.registrarReimpresion(item.id, formato, 'Reimpresión de copia desde Gestión de Recibos');
      }
      const datos: ReciboDatos = {
        codigo_transaccion: item.codigo_transaccion,
        numero_documento: item.documento_visible ?? null,
        fecha_pago: new Date(item.fecha_pago),
        cajero: item.cajero || 'Sistema de Recaudación',
        nombre_pagador: item.nombre_pagador,
        tipo_pagador: item.tipo_pagador === 'socio' ? 'Socio titular' : 'Inquilino',
        dni_pagador: item.dni_pagador,
        codigo_puesto: item.codigo_puesto,
        metodo_pago: item.metodo_pago,
        comprobante: item.comprobante,
        observacion: item.observacion,
        detalle: item.detalle.map(d => ({
          concepto: d.codigo_puesto && d.codigo_puesto !== item.codigo_puesto
            ? `${d.concepto} · ${d.codigo_puesto}`
            : d.concepto,
          periodo: formatPeriodo(d.periodo_anio, d.periodo_mes),
          saldo_original: d.monto_original,
          aplicado: d.monto_aplicado,
          cubierto_completo: d.monto_aplicado >= d.monto_original,
        })),
        total_pagado: (item.total_aplicado ?? 0) > 0 ? (item.total_aplicado ?? item.monto_total) : item.monto_total,
        saldo_a_favor: item.tiene_snapshot_emision
          ? Number(item.excedente_generado ?? 0)
          : undefined,
        advertenciaHistorica: item.tiene_snapshot_emision
          ? null
          : 'Reimpresión histórica sin snapshot de saldo previo en emisión; el saldo actual de cuenta no se imprime en copias históricas.',
        monto_recibido: item.monto_total,
        saldo_utilizado: item.saldo_utilizado ?? 0,
        esCopia,
        versionRectificada: item.version_actual,
        referenciaOriginal: item.codigo_transaccion,
      };
      await this.pdfService.generarYAbrir(datos, formato);
    } catch (e: unknown) {
      this.errorGeneral.set(mensajeAmigable(e, 'No se pudo generar el comprobante PDF.'));
    }
  }

  abrirCorregir(item: ReciboEmitidoItem): void {
    this.errorModal.set(null);
    this.modalCorregir.set(item);
    this.correccionForm.set({
      fecha_pago_ymd: fechaALimaISO(item.fecha_pago),
      metodo_pago: item.metodo_pago,
      comprobante: item.comprobante ?? '',
      limpiar_comprobante: false,
      observacion: item.observacion ?? '',
      motivo: '',
    });
    this.corregirIdempotencyKey.set(this.nuevoUuid());
  }

  setCorregirCampo(
    campo: 'fecha_pago_ymd' | 'metodo_pago' | 'comprobante' | 'observacion' | 'motivo',
    ev: Event,
  ): void {
    const val = (ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement).value;
    this.correccionForm.update(f => ({ ...f, [campo]: val }));
  }

  toggleLimpiarComprobante(ev: Event): void {
    const checked = (ev.target as HTMLInputElement).checked;
    this.correccionForm.update(f => ({
      ...f,
      limpiar_comprobante: checked,
      comprobante: checked ? '' : f.comprobante,
    }));
  }

  async guardarCorreccion(): Promise<void> {
    const item = this.modalCorregir();
    const form = this.correccionForm();
    if (!item) return;
    if (form.motivo.trim().length < 5) {
      this.errorModal.set('El motivo debe tener al menos 5 caracteres.');
      return;
    }
    const key = this.corregirIdempotencyKey() ?? this.nuevoUuid();
    this.corregirIdempotencyKey.set(key);

    this.guardando.set(true);
    this.errorModal.set(null);
    try {
      const res = await this.svc.corregirRecibo({
        pago_id: item.id,
        fecha_pago_ymd: form.fecha_pago_ymd,
        metodo_pago: form.metodo_pago,
        comprobante: form.comprobante,
        limpiar_comprobante: form.limpiar_comprobante,
        observacion: form.observacion,
        motivo: form.motivo,
        expected_updated_at: item.updated_at,
        idempotency_key: key,
      });
      this.modalCorregir.set(null);
      await this.buscar();
      const actualizado = this.recibos().find(r => r.id === item.id) ?? null;
      this.reciboRectificadoReciente.set(actualizado);
      this.mensajeExito.set(
        `Recibo ${item.codigo_transaccion} rectificado correctamente (v${res.version_actual}).`,
      );
    } catch (e: unknown) {
      this.errorModal.set(mensajeAmigable(e, 'No se pudo corregir el recibo.'));
    } finally {
      this.guardando.set(false);
    }
  }

  async abrirRedistribuir(item: ReciboEmitidoItem): Promise<void> {
    this.errorModal.set(null);
    this.modalRedistribuir.set(item);
    this.motivoRedistribucion.set('');
    this.redistIdempotencyKey.set(this.nuevoUuid());
    this.cargandoDeudas.set(true);
    this.deudasRedistribucion.set([]);
    this.redistMap.set(new Map());
    try {
      const lista = await this.svc.cargarDeudasParaRedistribucion(item);
      this.deudasRedistribucion.set(lista);
      const map = new Map<number, number>();
      for (const d of lista) {
        if (d.aplicado_actual > 0) map.set(d.monto_id, d.aplicado_actual);
      }
      this.redistMap.set(map);
    } catch (e: unknown) {
      this.errorModal.set(mensajeAmigable(e, 'No se pudieron cargar las deudas del pagador.'));
    } finally {
      this.cargandoDeudas.set(false);
    }
  }

  getNuevoMontoRedist(montoId: number): number {
    return this.redistMap().get(montoId) ?? 0;
  }

  setNuevoMontoRedist(montoId: number, maxDisp: number, ev: Event): void {
    const raw = parseFloat((ev.target as HTMLInputElement).value);
    const val = Number.isNaN(raw) || raw < 0 ? 0 : Math.round(Math.min(raw, maxDisp) * 100) / 100;
    const next = new Map(this.redistMap());
    if (val <= 0) {
      next.delete(montoId);
    } else {
      next.set(montoId, val);
    }
    this.redistMap.set(next);
  }

  onMotivoRedistInput(ev: Event): void {
    this.motivoRedistribucion.set((ev.target as HTMLTextAreaElement).value);
  }

  async guardarRedistribucion(): Promise<void> {
    const item = this.modalRedistribuir();
    if (!item || !this.cuadreRedistribucionOk()) return;
    if (this.motivoRedistribucion().trim().length < 5) {
      this.errorModal.set('El motivo de redistribución es obligatorio (mínimo 5 caracteres).');
      return;
    }

    const distribucion = Array.from(this.redistMap().entries())
      .filter(([, m]) => m > 0)
      .map(([monto_id, monto_aplicado]) => ({ monto_id, monto_aplicado }));

    const key = this.redistIdempotencyKey() ?? this.nuevoUuid();
    this.redistIdempotencyKey.set(key);

    this.guardando.set(true);
    this.errorModal.set(null);
    try {
      const res = await this.svc.redistribuirConceptos({
        pago_id: item.id,
        nueva_distribucion: distribucion,
        motivo: this.motivoRedistribucion(),
        expected_updated_at: item.updated_at,
        idempotency_key: key,
      });
      this.modalRedistribuir.set(null);
      await this.buscar();
      const actualizado = this.recibos().find(r => r.id === item.id) ?? null;
      this.reciboRectificadoReciente.set(actualizado);
      this.mensajeExito.set(
        `Conceptos de ${item.codigo_transaccion} redistribuidos sin variar el total cobrado (v${res.version_actual}).`,
      );
    } catch (e: unknown) {
      this.errorModal.set(mensajeAmigable(e, 'No se pudo completar la redistribución.'));
    } finally {
      this.guardando.set(false);
    }
  }

  cerrarModales(): void {
    if (this.guardando()) return;
    this.modalCorregir.set(null);
    this.modalRedistribuir.set(null);
    this.errorModal.set(null);
  }
}

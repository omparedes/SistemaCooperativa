import { Component, computed, effect, inject, OnDestroy, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe, DecimalPipe, NgClass } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { toSignal } from '@angular/core/rxjs-interop';
import { SociosService } from '../../core/services/socios.service';
import { PagosService } from '../../core/services/pagos.service';
import { PdfGeneratorService, ReciboDatos, FormatoImpresion } from '../../core/services/pdf-generator.service';
import { AuthService } from '../../core/services/auth.service';
import { DeudaPendiente, SocioDetalle } from './socio.model';
import { PagoHistorial, resumirPagoConSaldo } from '../pagos/pago.model';
import { BeneficiosService, BeneficioSocio } from '../../core/services/beneficios.service';
import { FormsModule } from '@angular/forms';

type Tab = 'pagos' | 'deudas' | 'configuracion' | 'dietas' | 'provision_social';

const MESES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Set','Oct','Nov','Dic'] as const;

function formatPeriodo(anio: number, mes: number): string {
  return `${MESES[mes - 1] ?? String(mes)}-${anio}`;
}

const MOTIVOS_ANULACION = [
  'Monto incorrecto',
  'Error de persona',
  'Transferencia errónea',
  'Yape falso',
  'Otro (especificar)',
] as const;

@Component({
  selector: 'app-socio-detail',
  standalone: true,
  imports: [NgClass, DatePipe, DecimalPipe, RouterModule, FormsModule],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="p-6 max-w-7xl mx-auto">
      <a routerLink="/socios"
        class="inline-flex items-center text-sm text-brand-600 dark:text-brand-400 hover:underline mb-4">
        ← Volver al directorio
      </a>

      @let d = detalle();

      @if (loading()) {
        <div class="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl p-12 flex items-center justify-center gap-3 text-gray-500 dark:text-gray-400">
          <span class="inline-block h-5 w-5 rounded-full border-2 border-brand-600 border-t-transparent animate-spin"></span>
          Cargando detalle del socio...
        </div>
      } @else if (error()) {
        <div class="p-4 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-800 dark:text-red-200 text-sm">
          <strong>Error:</strong> {{ error() }}
        </div>
      } @else if (d) {
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">

          <!-- ═══════════════════ TARJETA IZQUIERDA: PERFIL ═══════════════════ -->
          <aside class="lg:col-span-1 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm p-6">
            <div class="flex flex-col items-center text-center mb-6">
              <div class="w-20 h-20 rounded-full bg-brand-100 dark:bg-brand-900/30 flex items-center justify-center text-2xl font-semibold text-brand-700 dark:text-brand-300 mb-3">
                {{ iniciales() }}
              </div>
              <h2 class="text-xl font-semibold text-gray-900 dark:text-white">{{ d.apellidos }}</h2>
              @if (d.nombres) {
                <p class="text-sm text-gray-500 dark:text-gray-400">{{ d.nombres }}</p>
              }
              @if (d.es_institucional) {
                <span class="mt-2 inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300">
                  Titular institucional
                </span>
              }
            </div>

            <div class="flex items-center justify-center gap-2 mb-6">
              <span [ngClass]="d.estado === 'Activo'
                      ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'"
                    class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium">
                {{ d.estado }}
              </span>
              <span [ngClass]="d.habilitado
                      ? 'bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300'"
                    class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium">
                {{ d.habilitado ? 'Hábil' : 'Inhábil' }}
              </span>
            </div>

            <dl class="space-y-3 text-sm border-t border-gray-100 dark:border-gray-700 pt-4">
              <div>
                <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide">DNI</dt>
                <dd class="font-mono text-gray-900 dark:text-white">{{ d.dni }}</dd>
              </div>
              <div>
                <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide">Teléfono</dt>
                <dd class="text-gray-900 dark:text-white">{{ d.telefono || '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide">Email</dt>
                <dd class="text-gray-900 dark:text-white break-all">{{ d.email || '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide">Dirección</dt>
                <dd class="text-gray-900 dark:text-white">{{ d.direccion || '—' }}</dd>
              </div>
              <div>
                <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide">Fecha de ingreso</dt>
                <dd class="text-gray-900 dark:text-white">{{ d.fecha_ingreso | date:'dd/MM/yyyy' }}</dd>
              </div>
            </dl>

            <div class="border-t border-gray-100 dark:border-gray-700 mt-4 pt-4 space-y-3">
              <div>
                <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide mb-2">Puesto Principal</dt>
                @if (d.puesto_vigente; as pv) {
                  <div class="flex items-center gap-2">
                    <span class="inline-flex items-center px-3 py-1 rounded-lg text-sm font-semibold bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300">
                      {{ pv.codigo }}
                    </span>
                    @if (pv.giro) {
                      <span class="text-xs text-gray-500 dark:text-gray-400">· {{ pv.giro }}</span>
                    }
                  </div>
                } @else {
                  <p class="text-sm text-gray-400 dark:text-gray-500 italic">Sin puesto asignado</p>
                }
              </div>
              @if (d.almacenes_vigentes.length > 0) {
                <div>
                  <dt class="text-xs uppercase text-gray-500 dark:text-gray-400 tracking-wide mb-2">
                    Almacenes adicionales
                    <span class="ml-1 inline-flex items-center justify-center px-1.5 py-0.5 rounded-full text-xs bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">
                      {{ d.almacenes_vigentes.length }}
                    </span>
                  </dt>
                  <div class="flex flex-wrap gap-1.5">
                    @for (alm of d.almacenes_vigentes; track alm.id) {
                      <span class="inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300"
                            title="Almacén: {{ alm.giro }}">
                        {{ alm.codigo }}
                      </span>
                    }
                  </div>
                </div>
              }
            </div>

            <button (click)="irARegistrarPago()"
              [disabled]="!d.puesto_vigente || d.estado === 'Inactivo'"
              class="mt-6 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-brand-600 hover:bg-brand-700 disabled:bg-gray-300 dark:disabled:bg-gray-700 disabled:cursor-not-allowed text-white rounded-lg font-medium shadow-sm transition">
              💰 Registrar Pago
            </button>

            @if (authSvc.esAdmin()) {
              <button (click)="irAEditar()"
                class="mt-2 w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 border border-gray-300 dark:border-gray-600 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 rounded-lg font-medium shadow-sm transition text-sm">
                <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125M18 14v4.75A2.25 2.25 0 0115.75 21H5.25A2.25 2.25 0 013 18.75V8.25A2.25 2.25 0 015.25 6H10"/>
                </svg>
                Editar Datos
              </button>
            }
            @if (!d.puesto_vigente) {
              <p class="mt-2 text-xs text-center text-gray-500 dark:text-gray-400">
                Asigna un puesto antes de registrar pagos.
              </p>
            } @else if (d.estado === 'Inactivo') {
              <p class="mt-2 text-xs text-center text-amber-600 dark:text-amber-400">
                Socio Inactivo: no genera nuevos cobros.
              </p>
            }
          </aside>

          <!-- ═══════════════════ TARJETA DERECHA: TABS ═══════════════════════ -->
          <section class="lg:col-span-2 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl shadow-sm">
            <div class="border-b border-gray-200 dark:border-gray-700 px-4">
              <nav class="flex gap-1" role="tablist">
                <button (click)="tab.set('pagos')" role="tab"
                  [ngClass]="tab() === 'pagos'
                    ? 'text-brand-600 dark:text-brand-400 border-brand-600 dark:border-brand-400'
                    : 'text-gray-500 border-transparent'"
                  class="px-4 py-3 -mb-px border-b-2 font-medium text-sm transition hover:text-brand-600 dark:hover:text-brand-400">
                  Historial de Pagos
                  @if (historialLoading()) {
                    <span class="ml-1.5 inline-block h-3 w-3 rounded-full border border-brand-400 border-t-transparent animate-spin align-middle"></span>
                  } @else if (historial().length > 0) {
                    <span class="ml-1.5 inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs bg-brand-100 dark:bg-brand-900/40 text-brand-600 dark:text-brand-300">
                      {{ historial().length }}
                    </span>
                  }
                </button>

                <button (click)="tab.set('deudas'); cargarDeudasTab()" role="tab"
                  [ngClass]="tab() === 'deudas'
                    ? 'text-brand-600 dark:text-brand-400 border-brand-600 dark:border-brand-400'
                    : 'text-gray-500 border-transparent'"
                  class="px-4 py-3 -mb-px border-b-2 font-medium text-sm transition hover:text-brand-600 dark:hover:text-brand-400">
                  Deudas Pendientes
                  @if (deudasLoading()) {
                    <span class="ml-1.5 inline-block h-3 w-3 rounded-full border border-red-400 border-t-transparent animate-spin align-middle"></span>
                  } @else if (deudas().length > 0) {
                    <span class="ml-1.5 inline-flex items-center justify-center px-2 py-0.5 rounded-full text-xs bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300">
                      {{ deudas().length }}
                    </span>
                  }
                </button>

                @if (d.estado === 'Activo' && authSvc.esAdmin()) {
                  <button (click)="tab.set('configuracion')" role="tab"
                    [ngClass]="tab() === 'configuracion'
                      ? 'text-brand-600 dark:text-brand-400 border-brand-600 dark:border-brand-400'
                      : 'text-gray-500 border-transparent'"
                    class="px-4 py-3 -mb-px border-b-2 font-medium text-sm transition hover:text-brand-600 dark:hover:text-brand-400">
                    Configuración
                  </button>
                }

                <button (click)="tab.set('dietas'); cargarDietasTab()" role="tab"
                  [ngClass]="tab() === 'dietas'
                    ? 'text-brand-600 dark:text-brand-400 border-brand-600 dark:border-brand-400'
                    : 'text-gray-500 border-transparent'"
                  class="px-4 py-3 -mb-px border-b-2 font-medium text-sm transition hover:text-brand-600 dark:hover:text-brand-400">
                  Dietas
                  @if (dietasLoading()) {
                    <span class="ml-1.5 inline-block h-3 w-3 rounded-full border border-brand-400 border-t-transparent animate-spin align-middle"></span>
                  }
                </button>

                <button (click)="tab.set('provision_social'); cargarProvisionSocialTab()" role="tab"
                  [ngClass]="tab() === 'provision_social'
                    ? 'text-brand-600 dark:text-brand-400 border-brand-600 dark:border-brand-400'
                    : 'text-gray-500 border-transparent'"
                  class="px-4 py-3 -mb-px border-b-2 font-medium text-sm transition hover:text-brand-600 dark:hover:text-brand-400">
                  Provisión Social
                  @if (provisionSocialLoading()) {
                    <span class="ml-1.5 inline-block h-3 w-3 rounded-full border border-brand-400 border-t-transparent animate-spin align-middle"></span>
                  }
                </button>
              </nav>
            </div>

            <div class="p-4">
              <!-- ─── TAB: PAGOS ─────────────────────────────────────────────── -->
              @if (tab() === 'pagos') {
                @if (historialLoading()) {
                  <div class="py-12 flex items-center justify-center gap-3 text-gray-400 dark:text-gray-500">
                    <span class="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-t-transparent animate-spin"></span>
                    Cargando historial de pagos...
                  </div>

                } @else if (historialError()) {
                  <div class="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm">
                    {{ historialError() }}
                  </div>

                } @else if (historial().length === 0) {
                  <div class="py-16 flex flex-col items-center text-center text-gray-500 dark:text-gray-400">
                    <svg class="h-12 w-12 mb-3 opacity-30" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
                    </svg>
                    <p class="font-medium text-gray-700 dark:text-gray-300">Sin pagos registrados</p>
                    <p class="text-sm mt-1">Los recibos de este socio aparecerán aquí.</p>
                  </div>

                } @else {
                  <!-- Indicador de Realtime -->
                  <div class="mb-3 flex items-center gap-1.5 text-xs text-gray-400 dark:text-gray-500">
                    <span class="inline-block h-2 w-2 rounded-full bg-green-400 animate-pulse"></span>
                    Actualización en tiempo real activa
                  </div>

                  <div class="overflow-x-auto">
                    <table class="w-full text-sm">
                      <thead class="bg-gray-50 dark:bg-gray-900/50 text-gray-600 dark:text-gray-400 uppercase text-xs">
                        <tr>
                          <th class="px-3 py-2.5 text-left font-medium">Fecha / Hora</th>
                          <th class="px-3 py-2.5 text-left font-medium">Código</th>
                          <th class="px-3 py-2.5 text-right font-medium">Monto</th>
                          <th class="px-3 py-2.5 text-center font-medium">Método</th>
                          <th class="px-3 py-2.5 text-center font-medium">Conceptos</th>
                          <th class="px-3 py-2.5 text-right font-medium">Acciones</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                        @for (p of historial(); track p.id) {
                          <tr [ngClass]="p.anulado
                              ? 'bg-red-50/40 dark:bg-red-900/10 opacity-75'
                              : 'hover:bg-gray-50 dark:hover:bg-gray-800/60'"
                            class="transition">
                            <!-- Fecha -->
                            <td class="px-3 py-2.5 text-xs whitespace-nowrap"
                              [ngClass]="p.anulado ? 'text-gray-400 dark:text-gray-500' : 'text-gray-600 dark:text-gray-400'">
                              {{ p.fecha_pago | date:'dd/MM/yyyy HH:mm' }}
                            </td>

                            <!-- Código + badge ANULADO -->
                            <td class="px-3 py-2.5">
                              <span class="font-mono text-xs whitespace-nowrap"
                                [ngClass]="p.anulado
                                  ? 'line-through text-gray-400 dark:text-gray-500'
                                  : 'text-brand-600 dark:text-brand-400'">
                                {{ p.codigo_transaccion }}
                              </span>
                              @if (p.anulado) {
                                <span class="block mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-red-600 dark:text-red-400">
                                  Anulado
                                  @if (p.motivo_anulacion) {
                                    <span class="font-normal normal-case tracking-normal">· {{ p.motivo_anulacion }}</span>
                                  }
                                </span>
                              }
                            </td>

                            <!-- Monto -->
                            <td class="px-3 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap"
                              [ngClass]="p.anulado
                                ? 'line-through text-gray-400 dark:text-gray-500'
                                : 'text-gray-900 dark:text-white'">
                              S/ {{ resumenPago(p).importeRecibo.toFixed(2) }}
                            </td>

                            <!-- Método -->
                            <td class="px-3 py-2.5 text-center">
                              @if (!p.anulado) {
                                @if (resumenPago(p).esSoloSaldoFavor) {
                                  <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-purple-50 dark:bg-purple-900/30 text-purple-700 dark:text-purple-300">
                                    Saldo a favor
                                  </span>
                                } @else if (resumenPago(p).esMixto) {
                                  <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-amber-50 dark:bg-amber-900/30 text-amber-700 dark:text-amber-300">
                                    {{ resumenPago(p).etiquetaMetodo }}
                                  </span>
                                } @else if (p.metodo_pago === 'Efectivo') {
                                  <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-green-50 dark:bg-green-900/30 text-green-700 dark:text-green-300">
                                    Efectivo
                                  </span>
                                } @else {
                                  <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300">
                                    Transferencia
                                  </span>
                                }
                              } @else {
                                <span class="text-xs text-gray-400 dark:text-gray-500">—</span>
                              }
                            </td>

                            <!-- Conceptos -->
                            <td class="px-3 py-2.5 text-center">
                              <span class="inline-flex items-center px-2 py-0.5 rounded-full text-xs"
                                [ngClass]="p.anulado
                                  ? 'bg-red-50 dark:bg-red-900/20 text-red-400 dark:text-red-500 line-through'
                                  : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300'">
                                {{ p.detalle.length }} {{ p.detalle.length === 1 ? 'concepto' : 'conceptos' }}
                              </span>
                            </td>

                            <!-- Acciones -->
                            <td class="px-3 py-2.5 text-right">
                              <div class="flex items-center justify-end gap-1">
                                <!-- Recibo (Selección A4 o Ticket 80 mm) -->
                                <div class="inline-flex items-center rounded-lg border border-gray-200 dark:border-gray-600 shadow-xs overflow-hidden">
                                  <button
                                    type="button"
                                    (click)="abrirReciboPdf(p, 'A4')"
                                    [disabled]="generandoPdfId() === p.id"
                                    title="Abrir recibo PDF A4 (Predeterminado)"
                                    class="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700/60 transition disabled:opacity-40 border-r border-gray-200 dark:border-gray-600">
                                    @if (generandoPdfId() === p.id && formatoGenerandoId() === 'A4') {
                                      <svg class="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                                        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                                        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
                                      </svg>
                                    } @else {
                                      <svg class="h-3.5 w-3.5 text-red-500" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/>
                                      </svg>
                                    }
                                    <span>A4</span>
                                  </button>
                                  <button
                                    type="button"
                                    (click)="abrirReciboPdf(p, 'TICKET_80MM')"
                                    [disabled]="generandoPdfId() === p.id"
                                    title="Abrir ticket térmico (80 mm)"
                                    class="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-700/60 transition disabled:opacity-40">
                                    @if (generandoPdfId() === p.id && formatoGenerandoId() === 'TICKET_80MM') {
                                      <svg class="h-3.5 w-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                                        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                                        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
                                      </svg>
                                    } @else {
                                      <svg class="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                        <path stroke-linecap="round" stroke-linejoin="round" d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z"/>
                                      </svg>
                                    }
                                    <span>Ticket</span>
                                  </button>
                                </div>

                                <!-- Anular (solo Admin, solo pagos vigentes) -->
                                @if (authSvc.esAdmin() && !p.anulado) {
                                  <button
                                    (click)="abrirModalAnular(p)"
                                    title="Anular recibo"
                                    class="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-red-200 dark:border-red-800 text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 hover:border-red-400 transition text-xs">
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                      <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
                                    </svg>
                                    Anular
                                  </button>
                                }
                              </div>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                }

              <!-- ─── TAB: DEUDAS ──────────────────────────────────────────── -->
              } @else if (tab() === 'deudas') {
                @if (deudasLoading()) {
                  <div class="py-12 flex items-center justify-center gap-3 text-gray-400 dark:text-gray-500">
                    <span class="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-t-transparent animate-spin"></span>
                    Cargando deudas...
                  </div>
                } @else if (deudasError()) {
                  <div class="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm">
                    {{ deudasError() }}
                  </div>
                } @else if (deudas().length === 0) {
                  <div class="py-16 flex flex-col items-center text-center text-gray-500 dark:text-gray-400">
                    <svg class="h-10 w-10 mb-3 opacity-30" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/>
                    </svg>
                    <p class="font-medium text-gray-700 dark:text-gray-300">Sin deudas pendientes</p>
                    <p class="text-sm mt-1">Este socio está al día.</p>
                  </div>
                } @else {
                  <div class="overflow-x-auto">
                    <table class="w-full text-sm">
                      <thead class="bg-gray-50 dark:bg-gray-900/50 text-gray-600 dark:text-gray-400 uppercase text-xs">
                        <tr>
                          <th class="px-3 py-2.5 text-left font-medium">Concepto</th>
                          <th class="px-3 py-2.5 text-left font-medium">Periodo</th>
                          <th class="px-3 py-2.5 text-left font-medium">Origen</th>
                          <th class="px-3 py-2.5 text-right font-medium">Monto</th>
                          <th class="px-3 py-2.5 text-right font-medium">Saldo</th>
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                        @for (deuda of deudas(); track deuda.id) {
                          <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/60 transition">
                            <td class="px-3 py-2.5 font-medium text-gray-900 dark:text-white">{{ deuda.concepto }}</td>
                            <td class="px-3 py-2.5 text-gray-600 dark:text-gray-400 whitespace-nowrap">
                              {{ formatPeriodo(deuda.periodo_anio, deuda.periodo_mes) }}
                            </td>
                            <td class="px-3 py-2.5 text-xs text-gray-500 dark:text-gray-400">{{ deuda.origen }}</td>
                            <td class="px-3 py-2.5 text-right tabular-nums text-gray-700 dark:text-gray-300">
                              S/ {{ deuda.monto.toFixed(2) }}
                            </td>
                            <td class="px-3 py-2.5 text-right tabular-nums font-semibold text-red-600 dark:text-red-400">
                              S/ {{ deuda.saldo.toFixed(2) }}
                            </td>
                          </tr>
                        }
                      </tbody>
                      <tfoot class="border-t-2 border-gray-200 dark:border-gray-700">
                        <tr>
                          <td colspan="4" class="px-3 py-2.5 text-right text-sm font-semibold text-gray-700 dark:text-gray-300">
                            Total pendiente:
                          </td>
                          <td class="px-3 py-2.5 text-right tabular-nums font-bold text-red-600 dark:text-red-400">
                            S/ {{ totalDeuda().toFixed(2) }}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                }

              <!-- ─── TAB: CONFIGURACIÓN ────────────────────────────────────── -->
              } @else if (tab() === 'configuracion') {
                <div class="space-y-5 max-w-md py-2">
                  <p class="text-sm text-gray-500 dark:text-gray-400">
                    Controla qué cargos fijos se generan para este socio en cada período mensual.
                    Los cambios aplican desde el siguiente ciclo de facturación.
                  </p>

                  @if (errorCargo()) {
                    <div class="p-3 rounded-lg bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 text-red-700 dark:text-red-300 text-sm">
                      {{ errorCargo() }}
                    </div>
                  }

                  <!-- Toggle Gastos Administrativos -->
                  <div class="flex items-center justify-between p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/30">
                    <div>
                      <p class="text-sm font-medium text-gray-900 dark:text-white">Gastos Administrativos</p>
                      <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Incluir en el cargo fijo mensual</p>
                    </div>
                    <button
                      (click)="onToggleCargo('admin')"
                      [disabled]="togglingCargo() === 'admin'"
                      [title]="d.cobro_admin_activo ? 'Desactivar' : 'Activar'"
                      class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed"
                      [ngClass]="d.cobro_admin_activo
                        ? 'bg-brand-600 dark:bg-brand-500'
                        : 'bg-gray-300 dark:bg-gray-600'">
                      <span class="inline-block h-4 w-4 rounded-full bg-white shadow-sm transform transition-transform"
                        [ngClass]="d.cobro_admin_activo ? 'translate-x-6' : 'translate-x-1'">
                      </span>
                    </button>
                  </div>

                  <!-- Toggle Previsión Social -->
                  <div class="flex items-center justify-between p-4 rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/30">
                    <div>
                      <p class="text-sm font-medium text-gray-900 dark:text-white">Previsión Social</p>
                      <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5">Incluir en el cargo fijo mensual</p>
                    </div>
                    <button
                      (click)="onToggleCargo('prev_social')"
                      [disabled]="togglingCargo() === 'prev_social'"
                      [title]="d.cobro_prev_social_activo ? 'Desactivar' : 'Activar'"
                      class="relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-1 disabled:opacity-50 disabled:cursor-not-allowed"
                      [ngClass]="d.cobro_prev_social_activo
                        ? 'bg-brand-600 dark:bg-brand-500'
                        : 'bg-gray-300 dark:bg-gray-600'">
                      <span class="inline-block h-4 w-4 rounded-full bg-white shadow-sm transform transition-transform"
                        [ngClass]="d.cobro_prev_social_activo ? 'translate-x-6' : 'translate-x-1'">
                      </span>
                    </button>
                  </div>
                </div>
              }

              <!-- ─── TAB: DIETAS ────────────────────────────────────────────── -->
              @else if (tab() === 'dietas') {
                <div class="mb-4 flex justify-between items-center">
                  <div>
                    <h3 class="text-sm font-semibold text-gray-900 dark:text-white">Historial de Dietas</h3>
                    <p class="text-xs text-gray-500">Dietas otorgadas a este socio.</p>
                  </div>
                  @if (authSvc.esAdmin()) {
                    <button (click)="abrirModalBeneficio('dieta')" class="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium rounded-lg transition">
                      + Nueva Dieta
                    </button>
                  }
                </div>

                @if (beneficioExito()) {
                  <div class="mb-4 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
                    <span>{{ beneficioExito() }}</span>
                    <button type="button" (click)="beneficioExito.set(null)" class="text-emerald-600 hover:text-emerald-800 dark:text-emerald-400">✕</button>
                  </div>
                }

                @if (dietasLoading()) {
                  <div class="py-12 flex items-center justify-center gap-3 text-gray-400">
                    <span class="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-t-transparent animate-spin"></span>
                    Cargando dietas...
                  </div>
                } @else if (dietasError()) {
                  <div class="p-3 rounded-lg bg-red-50 text-red-700 text-sm border border-red-200">
                    {{ dietasError() }}
                  </div>
                } @else if (dietas().length === 0) {
                  <div class="py-16 text-center text-gray-500">
                    <p class="font-medium">Sin dietas registradas</p>
                  </div>
                } @else {
                  <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                    <table class="w-full text-sm text-left">
                      <thead class="bg-gray-50 dark:bg-gray-900/50 text-xs uppercase text-gray-500">
                        <tr>
                          <th class="px-4 py-3">Fecha</th>
                          <th class="px-4 py-3">Concepto</th>
                          <th class="px-4 py-3 text-right">Monto</th>
                          @if (authSvc.esAdmin()) {
                            <th class="px-4 py-3 text-center w-28">Acciones</th>
                          }
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                        @for (d of dietas(); track d.id) {
                          <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                            <td class="px-4 py-3 whitespace-nowrap">{{ d.fecha | date:'dd/MM/yyyy' }}</td>
                            <td class="px-4 py-3">
                              <span class="block font-medium text-gray-900 dark:text-white">{{ d.motivo || '—' }}</span>
                              @if (d.observacion) { <span class="block text-xs text-gray-500 dark:text-gray-400">{{ d.observacion }}</span> }
                            </td>
                            <td class="px-4 py-3 text-right font-medium text-gray-900 dark:text-white whitespace-nowrap">
                              S/ {{ d.monto | number:'1.2-2' }}
                            </td>
                            @if (authSvc.esAdmin()) {
                              <td class="px-4 py-3 text-center whitespace-nowrap">
                                <div class="inline-flex items-center justify-center gap-1">
                                  <button type="button"
                                    (click)="abrirModalEditarBeneficio(d)"
                                    title="Editar dieta"
                                    class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-900/20 transition">
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                      <path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                                    </svg>
                                    Editar
                                  </button>
                                  <button type="button"
                                    (click)="abrirModalEliminarBeneficio(d)"
                                    title="Eliminar dieta"
                                    class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20 transition">
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                      <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                                    </svg>
                                    Eliminar
                                  </button>
                                </div>
                              </td>
                            }
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                }
              }

              <!-- ─── TAB: PROVISIÓN SOCIAL ─────────────────────────────────── -->
              @else if (tab() === 'provision_social') {
                <div class="mb-4 flex justify-between items-center">
                  <div>
                    <h3 class="text-sm font-semibold text-gray-900 dark:text-white">Provisión Social</h3>
                    <p class="text-xs text-gray-500">Apoyos económicos entregados.</p>
                  </div>
                  @if (authSvc.esAdmin()) {
                    <button (click)="abrirModalBeneficio('provision_social')" class="px-3 py-1.5 bg-brand-600 hover:bg-brand-700 text-white text-xs font-medium rounded-lg transition">
                      + Nueva Provisión
                    </button>
                  }
                </div>

                @if (beneficioExito()) {
                  <div class="mb-4 flex items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800 dark:border-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300">
                    <span>{{ beneficioExito() }}</span>
                    <button type="button" (click)="beneficioExito.set(null)" class="text-emerald-600 hover:text-emerald-800 dark:text-emerald-400">✕</button>
                  </div>
                }

                @if (provisionSocialLoading()) {
                  <div class="py-12 flex items-center justify-center gap-3 text-gray-400">
                    <span class="inline-block h-4 w-4 rounded-full border-2 border-brand-500 border-t-transparent animate-spin"></span>
                    Cargando provisión social...
                  </div>
                } @else if (provisionSocialError()) {
                  <div class="p-3 rounded-lg bg-red-50 text-red-700 text-sm border border-red-200">
                    {{ provisionSocialError() }}
                  </div>
                } @else if (provisionSocial().length === 0) {
                  <div class="py-16 text-center text-gray-500">
                    <p class="font-medium">Sin apoyos de provisión social registrados</p>
                  </div>
                } @else {
                  <div class="overflow-x-auto rounded-lg border border-gray-200 dark:border-gray-700">
                    <table class="w-full text-sm text-left">
                      <thead class="bg-gray-50 dark:bg-gray-900/50 text-xs uppercase text-gray-500">
                        <tr>
                          <th class="px-4 py-3">Fecha</th>
                          <th class="px-4 py-3">Motivo</th>
                          <th class="px-4 py-3 text-right">Monto</th>
                          @if (authSvc.esAdmin()) {
                            <th class="px-4 py-3 text-center w-28">Acciones</th>
                          }
                        </tr>
                      </thead>
                      <tbody class="divide-y divide-gray-200 dark:divide-gray-700">
                        @for (p of provisionSocial(); track p.id) {
                          <tr class="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                            <td class="px-4 py-3 whitespace-nowrap">{{ p.fecha | date:'dd/MM/yyyy' }}</td>
                            <td class="px-4 py-3">
                              <span class="block font-medium text-gray-900 dark:text-white">{{ p.motivo || '—' }}</span>
                              @if (p.observacion) { <span class="block text-xs text-gray-500 dark:text-gray-400">{{ p.observacion }}</span> }
                            </td>
                            <td class="px-4 py-3 text-right font-medium text-gray-900 dark:text-white whitespace-nowrap">
                              S/ {{ p.monto | number:'1.2-2' }}
                            </td>
                            @if (authSvc.esAdmin()) {
                              <td class="px-4 py-3 text-center whitespace-nowrap">
                                <div class="inline-flex items-center justify-center gap-1">
                                  <button type="button"
                                    (click)="abrirModalEditarBeneficio(p)"
                                    title="Editar provisión social"
                                    class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-900/20 transition">
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                      <path stroke-linecap="round" stroke-linejoin="round" d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z"/>
                                    </svg>
                                    Editar
                                  </button>
                                  <button type="button"
                                    (click)="abrirModalEliminarBeneficio(p)"
                                    title="Eliminar provisión social"
                                    class="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20 transition">
                                    <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                                      <path stroke-linecap="round" stroke-linejoin="round" d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/>
                                    </svg>
                                    Eliminar
                                  </button>
                                </div>
                              </td>
                            }
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                }
              }
            </div>
          </section>
        </div>
      } @else {
        <p class="text-gray-500 dark:text-gray-400">Selecciona un socio.</p>
      }
    </div>

    <!-- ═══════════════════════════════════════════════════════════════════════ -->
    <!-- MODAL BENEFICIOS (CREAR / EDITAR DIETA O PROVISIÓN SOCIAL)              -->
    <!-- ═══════════════════════════════════════════════════════════════════════ -->
    @if (modalBeneficioAbierto()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        (click)="cerrarModalBeneficio()">
        <div class="w-full max-w-md bg-white dark:bg-gray-800 rounded-2xl shadow-2xl overflow-hidden"
          (click)="$event.stopPropagation()">
          
          <div class="flex items-start justify-between p-5 border-b border-gray-200 dark:border-gray-700">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-white">
                @if (beneficioEditandoId() !== null) {
                  {{ modalBeneficioTipo() === 'dieta' ? 'Editar Dieta' : 'Editar Provisión Social' }}
                } @else {
                  {{ modalBeneficioTipo() === 'dieta' ? 'Nueva Dieta' : 'Nueva Provisión Social' }}
                }
              </h3>
            </div>
            <button type="button" (click)="cerrarModalBeneficio()" class="text-gray-400 hover:text-gray-600 transition">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>

          <form (ngSubmit)="guardarBeneficio()" class="p-5 space-y-4">
            @if (beneficioError()) {
              <div class="p-3 rounded-lg bg-red-50 text-red-700 text-sm border border-red-200">
                {{ beneficioError() }}
              </div>
            }

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Fecha <span class="text-red-500">*</span></label>
              <input type="date" required [(ngModel)]="beneficioForm.fecha" name="fecha"
                class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-brand-500 focus:border-brand-500">
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">Monto (S/) <span class="text-red-500">*</span></label>
              <input type="number" required min="0.01" step="0.01" [(ngModel)]="beneficioForm.monto" name="monto"
                class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-brand-500 focus:border-brand-500">
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {{ modalBeneficioTipo() === 'dieta' ? 'Concepto o descripción' : 'Motivo' }} <span class="text-red-500">*</span>
              </label>
              <input type="text" required [(ngModel)]="beneficioForm.motivo" name="motivo"
                [placeholder]="modalBeneficioTipo() === 'dieta' ? 'Ej. Dieta mes de enero al cargo de...' : 'Ej. Previsión social por salud...'"
                class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-brand-500 focus:border-brand-500">
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {{ modalBeneficioTipo() === 'dieta' ? 'Referencia de recibo (RC) / Observaciones' : 'Observaciones / Referencia de recibo (Opcional)' }}
              </label>
              <textarea [(ngModel)]="beneficioForm.observacion" name="observacion" rows="2"
                placeholder="Ej. RC 8532"
                class="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 dark:bg-gray-700 dark:text-white rounded-lg focus:ring-brand-500 focus:border-brand-500"></textarea>
            </div>

            <div class="pt-4 flex gap-3">
              <button type="button" (click)="cerrarModalBeneficio()"
                [disabled]="beneficioGuardando()"
                class="flex-1 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 rounded-lg transition disabled:opacity-50">
                Cancelar
              </button>
              <button type="submit" [disabled]="beneficioGuardando()"
                class="flex-1 px-4 py-2 text-sm font-medium text-white bg-brand-600 hover:bg-brand-700 rounded-lg transition disabled:opacity-50 flex justify-center items-center gap-2">
                @if (beneficioGuardando()) {
                  <span class="inline-block h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                  Guardando...
                } @else {
                  {{ beneficioEditandoId() !== null ? 'Guardar cambios' : 'Guardar' }}
                }
              </button>
            </div>
          </form>
        </div>
      </div>
    }

    <!-- ═══════════════════════════════════════════════════════════════════════ -->
    <!-- MODAL CONFIRMAR ELIMINACIÓN DE BENEFICIO (DIETA / PROVISIÓN SOCIAL)     -->
    <!-- ═══════════════════════════════════════════════════════════════════════ -->
    @if (modalEliminarBeneficioAbierto() && beneficioAEliminar(); as ben) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        (click)="cerrarModalEliminarBeneficio()">
        <div class="w-full max-w-md bg-white dark:bg-gray-800 rounded-2xl shadow-2xl overflow-hidden"
          (click)="$event.stopPropagation()">

          <div class="flex items-start justify-between p-5 border-b border-gray-200 dark:border-gray-700">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-white">
                {{ ben.tipo === 'dieta' ? 'Eliminar Dieta' : 'Eliminar Provisión Social' }}
              </h3>
              <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                Confirma los datos del registro antes de continuar
              </p>
            </div>
            <button type="button" (click)="cerrarModalEliminarBeneficio()"
              [disabled]="beneficioEliminando()"
              class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>

          <div class="p-5 space-y-4">
            <div class="rounded-xl bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 p-3.5 text-xs text-red-800 dark:text-red-300 leading-relaxed">
              ¿Estás seguro de que deseas eliminar este registro? El movimiento dejará de mostrarse en el historial del socio y en los reportes de {{ ben.tipo === 'dieta' ? 'Dietas' : 'Provisión Social' }}.
            </div>

            <div class="rounded-xl border border-gray-200 dark:border-gray-700 bg-gray-50 dark:bg-gray-900/40 p-4 space-y-2.5 text-sm">
              <div class="flex justify-between items-center">
                <span class="text-xs font-medium text-gray-500 dark:text-gray-400">Fecha:</span>
                <span class="font-medium text-gray-900 dark:text-white">{{ ben.fecha | date:'dd/MM/yyyy' }}</span>
              </div>
              <div>
                <span class="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-0.5">
                  {{ ben.tipo === 'dieta' ? 'Concepto:' : 'Motivo:' }}
                </span>
                <span class="block font-medium text-gray-900 dark:text-white break-words">{{ ben.motivo || '—' }}</span>
                @if (ben.observacion) {
                  <span class="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{{ ben.observacion }}</span>
                }
              </div>
              <div class="flex justify-between items-center pt-2 border-t border-gray-200 dark:border-gray-700">
                <span class="text-xs font-medium text-gray-500 dark:text-gray-400">Monto:</span>
                <span class="text-base font-bold text-gray-900 dark:text-white">S/ {{ ben.monto | number:'1.2-2' }}</span>
              </div>
            </div>

            @if (beneficioEliminarError()) {
              <div class="p-3 rounded-lg bg-red-50 text-red-700 text-xs border border-red-200">
                {{ beneficioEliminarError() }}
              </div>
            }
          </div>

          <div class="flex gap-3 px-5 pb-5">
            <button type="button" (click)="cerrarModalEliminarBeneficio()"
              [disabled]="beneficioEliminando()"
              class="flex-1 px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition disabled:opacity-50">
              Cancelar
            </button>
            <button type="button" (click)="confirmarEliminarBeneficio()"
              [disabled]="beneficioEliminando()"
              class="flex-1 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-red-300 dark:disabled:bg-red-900 text-white text-sm font-semibold transition disabled:cursor-not-allowed flex items-center justify-center gap-2">
              @if (beneficioEliminando()) {
                <span class="inline-block h-4 w-4 border-2 border-white border-t-transparent rounded-full animate-spin"></span>
                Eliminando...
              } @else {
                Confirmar eliminación
              }
            </button>
          </div>
        </div>
      </div>
    }

    <!-- ═══════════════════════════════════════════════════════════════════════ -->
    <!-- MODAL DE ANULACIÓN                                                      -->
    <!-- ═══════════════════════════════════════════════════════════════════════ -->
    @if (modalAnularAbierto()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
        (click)="cerrarModalAnular()">
        <div class="w-full max-w-md bg-white dark:bg-gray-800 rounded-2xl shadow-2xl overflow-hidden"
          (click)="$event.stopPropagation()">

          <!-- Cabecera del modal -->
          <div class="flex items-start justify-between p-5 border-b border-gray-200 dark:border-gray-700">
            <div>
              <h3 class="text-base font-semibold text-gray-900 dark:text-white">Anular Recibo</h3>
              <p class="mt-0.5 text-xs font-mono text-brand-600 dark:text-brand-400">
                {{ pagoAAnular()?.codigo_transaccion }}
              </p>
            </div>
            <button (click)="cerrarModalAnular()"
              class="text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 transition">
              <svg class="h-5 w-5" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12"/>
              </svg>
            </button>
          </div>

          <!-- Cuerpo del modal -->
          <div class="p-5 space-y-4">
            <!-- Advertencia -->
            <div class="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-800 dark:text-amber-300 leading-relaxed">
              <strong class="block mb-0.5">Acción irreversible</strong>
              El recibo quedará marcado como anulado y las deudas asociadas
              (S/ {{ pagoAAnular() ? resumenPago(pagoAAnular()!).importeRecibo.toFixed(2) : '0.00' }}) volverán a estado
              <strong>Pendiente</strong> para recobrarse correctamente.
            </div>

            <!-- Selector de motivo -->
            <div>
              <p class="text-xs font-medium text-gray-700 dark:text-gray-300 mb-2">Motivo de anulación</p>
              <div class="space-y-2">
                @for (m of MOTIVOS; track m) {
                  <button (click)="motivoSeleccionado.set(m)"
                    [ngClass]="motivoSeleccionado() === m
                      ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/20 text-brand-700 dark:text-brand-300'
                      : 'border-gray-200 dark:border-gray-600 text-gray-600 dark:text-gray-300 hover:border-gray-300 dark:hover:border-gray-500'"
                    class="w-full text-left px-4 py-2.5 rounded-xl border text-sm font-medium transition">
                    {{ m }}
                  </button>
                }
              </div>
            </div>

            <!-- Texto libre cuando el motivo es "Otro" -->
            @if (motivoSeleccionado() === 'Otro (especificar)') {
              <textarea
                [value]="motivoPersonalizado()"
                (input)="onMotivoInput($event)"
                rows="3"
                placeholder="Describe el motivo de la anulación..."
                class="w-full rounded-xl border border-gray-300 dark:border-gray-600 bg-white dark:bg-gray-700 px-3 py-2.5 text-sm text-gray-900 dark:text-white placeholder-gray-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20 focus:outline-none resize-none">
              </textarea>
            }

            <!-- Error inline -->
            @if (errorAnulacion()) {
              <p class="text-xs text-red-600 dark:text-red-400">{{ errorAnulacion() }}</p>
            }
          </div>

          <!-- Pie del modal -->
          <div class="flex gap-3 px-5 pb-5">
            <button (click)="cerrarModalAnular()"
              [disabled]="anulando()"
              class="flex-1 px-4 py-2.5 rounded-xl border border-gray-300 dark:border-gray-600 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 transition disabled:opacity-50">
              Cancelar
            </button>
            <button (click)="confirmarAnulacion()"
              [disabled]="!motivoFinal() || anulando()"
              class="flex-1 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-red-300 dark:disabled:bg-red-900 text-white text-sm font-semibold transition disabled:cursor-not-allowed">
              @if (anulando()) {
                <span class="inline-flex items-center gap-2 justify-center">
                  <svg class="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                    <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                    <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
                  </svg>
                  Anulando...
                </span>
              } @else {
                Confirmar Anulación
              }
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class SocioDetailComponent implements OnDestroy {
  private readonly route      = inject(ActivatedRoute);
  private readonly router     = inject(Router);
  private readonly svc        = inject(SociosService);
  private readonly pagosSvc   = inject(PagosService);
  private readonly pdfSvc     = inject(PdfGeneratorService);
  protected readonly authSvc  = inject(AuthService);
  private readonly beneficiosSvc = inject(BeneficiosService);

  irAEditar(): void {
    const id = this.socioId();
    if (id !== null) void this.router.navigate(['/socios/editar', id]);
  }

  private readonly idParam = toSignal(this.route.paramMap, { initialValue: null });

  readonly socioId = computed<number | null>(() => {
    const p = this.idParam();
    if (!p) return null;
    const n = Number(p.get('id'));
    return Number.isFinite(n) ? n : null;
  });

  readonly detalle          = signal<SocioDetalle | null>(null);
  readonly loading          = signal(false);
  readonly error            = signal<string | null>(null);
  readonly tab              = signal<Tab>('pagos');
  readonly historial        = signal<PagoHistorial[]>([]);
  readonly historialLoading = signal(false);
  readonly historialError   = signal<string | null>(null);
  readonly generandoPdfId     = signal<number | null>(null);
  readonly formatoGenerandoId = signal<FormatoImpresion | null>(null);

  // Deudas pendientes
  readonly deudas        = signal<DeudaPendiente[]>([]);
  readonly deudasLoading = signal(false);
  readonly deudasError   = signal<string | null>(null);

  // Configuración de cargos
  readonly togglingCargo = signal<'admin' | 'prev_social' | null>(null);
  readonly errorCargo    = signal<string | null>(null);

  // Estado del modal de anulación
  // Dietas y Provisión Social
  readonly dietas                 = signal<BeneficioSocio[]>([]);
  readonly dietasLoading          = signal(false);
  readonly dietasError            = signal<string | null>(null);

  readonly provisionSocial        = signal<BeneficioSocio[]>([]);
  readonly provisionSocialLoading = signal(false);
  readonly provisionSocialError   = signal<string | null>(null);

  // Modal Beneficios (Crear / Editar / Eliminar)
  readonly modalBeneficioAbierto         = signal(false);
  readonly modalBeneficioTipo            = signal<'dieta' | 'provision_social'>('dieta');
  readonly beneficioEditandoId           = signal<number | null>(null);
  readonly beneficioGuardando            = signal(false);
  readonly beneficioError                = signal<string | null>(null);
  readonly beneficioExito                = signal<string | null>(null);
  beneficioForm = { fecha: '', monto: 0, motivo: '', observacion: '' };

  readonly modalEliminarBeneficioAbierto = signal(false);
  readonly beneficioAEliminar            = signal<BeneficioSocio | null>(null);
  readonly beneficioEliminando           = signal(false);
  readonly beneficioEliminarError        = signal<string | null>(null);

  readonly modalAnularAbierto  = signal(false);
  readonly pagoAAnular         = signal<PagoHistorial | null>(null);
  readonly motivoSeleccionado  = signal('');
  readonly motivoPersonalizado = signal('');
  readonly anulando            = signal(false);
  readonly errorAnulacion      = signal<string | null>(null);

  protected readonly MOTIVOS = MOTIVOS_ANULACION;

  readonly motivoFinal = computed(() =>
    this.motivoSeleccionado() === 'Otro (especificar)'
      ? this.motivoPersonalizado().trim()
      : this.motivoSeleccionado(),
  );

  readonly totalDeuda = computed(() =>
    this.deudas().reduce((acc, d) => acc + d.saldo, 0),
  );

  readonly iniciales = computed(() => {
    const d = this.detalle();
    if (!d) return '?';
    return `${d.apellidos} ${d.nombres}`.trim()
      .split(/\s+/).filter(p => p.length > 0).slice(0, 2)
      .map(p => p[0].toUpperCase()).join('') || '?';
  });

  private cleanupRealtime: (() => void) | null = null;

  constructor() {
    effect(() => {
      const id = this.socioId();
      if (id !== null) {
        this.cleanupRealtime?.();
        this.cleanupRealtime = null;
        void this.cargar(id);
      }
    });
  }

  ngOnDestroy(): void {
    this.cleanupRealtime?.();
  }

  private async cargar(id: number): Promise<void> {
    this.loading.set(true);
    this.detalle.set(null);
    this.error.set(null);
    this.tab.set('pagos');
    this.historial.set([]);
    this.deudas.set([]);
    void this.cargarHistorial(id);
    try {
      const det = await this.svc.cargarDetalle(id);
      this.detalle.set(det);

      this.cleanupRealtime = this.pagosSvc.suscribirCambiosDePagos(
        id, 'socio', () => void this.cargarHistorial(id),
      );
    } catch (e: unknown) {
      this.error.set(e instanceof Error ? e.message : 'Error al cargar el detalle');
      this.historialLoading.set(false);
    } finally {
      this.loading.set(false);
    }
  }

  private async cargarHistorial(id: number): Promise<void> {
    this.historialLoading.set(true);
    this.historialError.set(null);
    try {
      const lista = await this.pagosSvc.obtenerHistorialPorPagador(id, 'socio');
      this.historial.set(lista);
    } catch (e: unknown) {
      this.historialError.set(e instanceof Error ? e.message : 'Error al cargar historial');
    } finally {
      this.historialLoading.set(false);
    }
  }

  irARegistrarPago(): void {
    void this.router.navigate(['/pagos/registrar']);
  }

  protected readonly formatPeriodo = formatPeriodo;

  cargarDeudasTab(): void {
    const id = this.socioId();
    if (!this.detalle() || !id || this.deudasLoading()) return;
    void this.cargarDeudas(id);
  }

  private async cargarDeudas(socioId: number): Promise<void> {
    this.deudasLoading.set(true);
    this.deudasError.set(null);
    try {
      const lista = await this.svc.cargarDeudasVigentes(socioId);
      this.deudas.set(lista);
    } catch (e: unknown) {
      this.deudasError.set(e instanceof Error ? e.message : 'Error al cargar deudas');
    } finally {
      this.deudasLoading.set(false);
    }
  }

  async onToggleCargo(cargo: 'admin' | 'prev_social'): Promise<void> {
    const d = this.detalle();
    const id = this.socioId();
    if (!d || !id || this.togglingCargo() === cargo) return;
    this.togglingCargo.set(cargo);
    this.errorCargo.set(null);
    const nuevoValor = cargo === 'admin' ? !d.cobro_admin_activo : !d.cobro_prev_social_activo;
    try {
      await this.svc.toggleCargoSocio(id, cargo, nuevoValor);
      const patch = cargo === 'admin'
        ? { cobro_admin_activo: nuevoValor }
        : { cobro_prev_social_activo: nuevoValor };
      this.detalle.update(s => s ? { ...s, ...patch } : s);
    } catch (e: unknown) {
      this.errorCargo.set(e instanceof Error ? e.message : 'Error al cambiar configuración');
    } finally {
      this.togglingCargo.set(null);
    }
  }

  // ─── Anulación ─────────────────────────────────────────────────────────────

  abrirModalAnular(pago: PagoHistorial): void {
    this.pagoAAnular.set(pago);
    this.motivoSeleccionado.set('');
    this.motivoPersonalizado.set('');
    this.errorAnulacion.set(null);
    this.modalAnularAbierto.set(true);
  }

  cerrarModalAnular(forzar = false): void {
    if (!forzar && this.anulando()) return;
    this.modalAnularAbierto.set(false);
    this.pagoAAnular.set(null);
  }

  onMotivoInput(ev: Event): void {
    this.motivoPersonalizado.set((ev.target as HTMLTextAreaElement).value);
  }

  async confirmarAnulacion(): Promise<void> {
    const pago = this.pagoAAnular();
    const id   = this.socioId();
    if (!pago || !id) return;

    const motivo = this.motivoFinal();
    if (!motivo) {
      this.errorAnulacion.set('Debes seleccionar o ingresar un motivo.');
      return;
    }

    this.anulando.set(true);
    this.errorAnulacion.set(null);
    try {
      await this.pagosSvc.anularPago(pago.id, motivo);
      this.cerrarModalAnular(true);
      await Promise.all([this.cargarHistorial(id), this.cargarDeudas(id)]);
    } catch (e: unknown) {
      this.errorAnulacion.set(e instanceof Error ? e.message : 'Error al anular el pago');
    } finally {
      this.anulando.set(false);
    }
  }

  // ─── PDF ───────────────────────────────────────────────────────────────────

  resumenPago(pago: PagoHistorial) {
    return resumirPagoConSaldo(pago);
  }

  async abrirReciboPdf(pago: PagoHistorial, formato: FormatoImpresion = 'A4'): Promise<void> {
    const d = this.detalle();
    if (!d) return;

    this.formatoGenerandoId.set(formato);
    this.generandoPdfId.set(pago.id);
    try {
      const res = resumirPagoConSaldo(pago);
      const datos: ReciboDatos = {
        codigo_transaccion: pago.codigo_transaccion,
        fecha_pago:         new Date(pago.fecha_pago),
        cajero:             'Sistema de Recaudación',
        nombre_pagador:     `${d.apellidos}, ${d.nombres}`,
        tipo_pagador:       'Socio titular',
        dni_pagador:        d.dni,
        codigo_puesto:      pago.codigo_puesto,
        metodo_pago:        pago.metodo_pago,
        comprobante:        pago.comprobante,
        detalle: pago.detalle.map(det => ({
          concepto:           det.codigo_puesto && det.codigo_puesto !== pago.codigo_puesto
            ? `${det.concepto} · ${det.codigo_puesto}`
            : det.concepto,
          periodo:            formatPeriodo(det.periodo_anio, det.periodo_mes),
          saldo_original:     det.monto_original,
          aplicado:           det.monto_aplicado,
          cubierto_completo:  det.monto_aplicado >= det.monto_original * 0.99,
        })),
        total_pagado:    res.importeRecibo,
        saldo_a_favor:   0,
        monto_recibido:  res.montoCaja,
        saldo_utilizado: res.saldoUtilizado,
      };
      await this.pdfSvc.generarYAbrir(datos, formato);
    } catch (e: unknown) {
      this.historialError.set(
        `No se pudo generar el recibo: ${e instanceof Error ? e.message : 'error desconocido'}`,
      );
    } finally {
      this.generandoPdfId.set(null);
      this.formatoGenerandoId.set(null);
    }
  }

  // ---------------------------------------------------------------------------
  // Beneficios (Dietas y Provisión Social)
  // ---------------------------------------------------------------------------

  async cargarDietasTab(): Promise<void> {
    const id = this.socioId();
    if (!id) return;
    this.dietasLoading.set(true);
    this.dietasError.set(null);
    try {
      const lista = await this.beneficiosSvc.obtenerPorSocio(id, 'dieta');
      this.dietas.set(lista);
    } catch (e: any) {
      this.dietasError.set(e.message || 'Error al cargar dietas');
    } finally {
      this.dietasLoading.set(false);
    }
  }

  async cargarProvisionSocialTab(): Promise<void> {
    const id = this.socioId();
    if (!id) return;
    this.provisionSocialLoading.set(true);
    this.provisionSocialError.set(null);
    try {
      const lista = await this.beneficiosSvc.obtenerPorSocio(id, 'provision_social');
      this.provisionSocial.set(lista);
    } catch (e: any) {
      this.provisionSocialError.set(e.message || 'Error al cargar provisión social');
    } finally {
      this.provisionSocialLoading.set(false);
    }
  }

  private mostrarExitoBeneficio(mensaje: string): void {
    this.beneficioExito.set(mensaje);
    setTimeout(() => {
      if (this.beneficioExito() === mensaje) {
        this.beneficioExito.set(null);
      }
    }, 4500);
  }

  abrirModalBeneficio(tipo: 'dieta' | 'provision_social'): void {
    if (!this.authSvc.esAdmin()) return;
    const d = new Date();
    this.beneficioForm = {
      fecha: d.toISOString().split('T')[0],
      monto: 0,
      motivo: '',
      observacion: '',
    };
    this.beneficioEditandoId.set(null);
    this.modalBeneficioTipo.set(tipo);
    this.beneficioError.set(null);
    this.modalBeneficioAbierto.set(true);
  }

  abrirModalEditarBeneficio(registro: BeneficioSocio): void {
    if (!this.authSvc.esAdmin()) return;
    this.beneficioForm = {
      fecha: (registro.fecha ?? '').slice(0, 10),
      monto: Number(registro.monto),
      motivo: (registro.motivo ?? '').trim(),
      observacion: (registro.observacion ?? '').trim(),
    };
    this.beneficioEditandoId.set(registro.id);
    this.modalBeneficioTipo.set(registro.tipo);
    this.beneficioError.set(null);
    this.modalBeneficioAbierto.set(true);
  }

  cerrarModalBeneficio(): void {
    if (this.beneficioGuardando()) return;
    this.modalBeneficioAbierto.set(false);
    this.beneficioEditandoId.set(null);
  }

  async guardarBeneficio(): Promise<void> {
    if (this.beneficioGuardando()) return;
    const id = this.socioId();
    if (!id) return;

    const fecha = (this.beneficioForm.fecha ?? '').trim();
    const monto = Number(this.beneficioForm.monto);
    const motivo = (this.beneficioForm.motivo ?? '').trim();
    const observacion = (this.beneficioForm.observacion ?? '').trim();
    const tipo = this.modalBeneficioTipo();

    if (!fecha) {
      this.beneficioError.set('La fecha es obligatoria.');
      return;
    }
    if (!Number.isFinite(monto) || monto <= 0) {
      this.beneficioError.set('El monto debe ser mayor a cero (S/ 0.00).');
      return;
    }
    if (!motivo) {
      this.beneficioError.set(
        tipo === 'dieta'
          ? 'El concepto o descripción es obligatorio.'
          : 'El motivo es obligatorio.',
      );
      return;
    }

    this.beneficioGuardando.set(true);
    this.beneficioError.set(null);
    try {
      const editId = this.beneficioEditandoId();
      if (editId !== null) {
        await this.beneficiosSvc.editar(editId, {
          socio_id: id,
          fecha,
          monto,
          motivo,
          observacion: observacion || undefined,
        });
      } else {
        await this.beneficiosSvc.crear({
          socio_id: id,
          tipo,
          fecha,
          monto,
          motivo,
          observacion: observacion || undefined,
        });
      }

      this.modalBeneficioAbierto.set(false);
      this.beneficioEditandoId.set(null);

      // Recargar la tabla activa inmediatamente
      if (tipo === 'dieta') {
        await this.cargarDietasTab();
        this.mostrarExitoBeneficio(
          editId !== null ? 'Dieta actualizada correctamente.' : 'Dieta registrada correctamente.',
        );
      } else {
        await this.cargarProvisionSocialTab();
        this.mostrarExitoBeneficio(
          editId !== null
            ? 'Provisión social actualizada correctamente.'
            : 'Provisión social registrada correctamente.',
        );
      }
    } catch (e: any) {
      this.beneficioError.set(e.message || 'Error al guardar el registro.');
    } finally {
      this.beneficioGuardando.set(false);
    }
  }

  abrirModalEliminarBeneficio(registro: BeneficioSocio): void {
    if (!this.authSvc.esAdmin()) return;
    this.beneficioAEliminar.set(registro);
    this.beneficioEliminarError.set(null);
    this.modalEliminarBeneficioAbierto.set(true);
  }

  cerrarModalEliminarBeneficio(): void {
    if (this.beneficioEliminando()) return;
    this.modalEliminarBeneficioAbierto.set(false);
    this.beneficioAEliminar.set(null);
    this.beneficioEliminarError.set(null);
  }

  async confirmarEliminarBeneficio(): Promise<void> {
    if (this.beneficioEliminando()) return;
    const reg = this.beneficioAEliminar();
    const socioId = this.socioId();
    if (!reg || !socioId) return;

    this.beneficioEliminando.set(true);
    this.beneficioEliminarError.set(null);
    try {
      await this.beneficiosSvc.eliminar(reg.id, socioId);

      const tipo = reg.tipo;
      this.modalEliminarBeneficioAbierto.set(false);
      this.beneficioAEliminar.set(null);

      if (tipo === 'dieta') {
        await this.cargarDietasTab();
        this.mostrarExitoBeneficio('Dieta eliminada correctamente.');
      } else {
        await this.cargarProvisionSocialTab();
        this.mostrarExitoBeneficio('Provisión social eliminada correctamente.');
      }
    } catch (e: any) {
      this.beneficioEliminarError.set(e.message || 'Error al eliminar el registro.');
    } finally {
      this.beneficioEliminando.set(false);
    }
  }
}

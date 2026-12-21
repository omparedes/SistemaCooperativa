import { Component, computed, inject, OnDestroy, OnInit, signal, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, ParamMap, Router, RouterModule } from '@angular/router';
import type { Subscription } from 'rxjs';
import { CuentaCorrienteService } from './cuenta-corriente.service';
import { AuthService } from '../../core/services/auth.service';
import { CapacidadesSistemaService } from '../../core/services/capacidades-sistema.service';
import {
  CONTADORES_VACIOS,
  ContadoresHistorialUnificado,
  FiltroOrigenHistorial,
  HistorialUnificadoService,
  RegistroHistorialUnificado,
} from '../../core/services/historial-unificado.service';
import { HistorialUnificadoPanelComponent } from '../../shared/components/historial-unificado-panel/historial-unificado-panel.component';
import { ErrorEscrituraCaja, esEscrituraIncierta } from '../../shared/utils/errores';
import { resumirPagoConSaldo } from '../pagos/pago.model';
import {
  construirFechaPagoLimaISO,
  fechaALimaISO,
  formatearFechaTicketLima,
  hoyLimaISO,
} from '../../shared/utils/fecha-lima.util';
import {
  AjustarSaldoForm,
  AjusteSaldoItem,
  DeudaItem,
  EditarPagoForm,
  MESES_NOMBRES,
  ModificarCargoForm,
  NuevoAbonoForm,
  NuevoCargoForm,
  PagoResumen,
  PersonaDetalle,
  TipoPersona,
} from './cuenta-corriente.model';

function formatSoles(n: number): string {
  return `S/ ${Number(n ?? 0).toFixed(2)}`;
}
function formatPeriodo(anio: number, mes: number): string {
  return `${MESES_NOMBRES[mes] ?? mes} ${anio}`;
}
function formatFecha(s: string): string {
  if (!s) return '—';
  return new Date(s).toLocaleDateString('es-PE', {
    timeZone: 'America/Lima',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}
function todayIso(): string {
  return hoyLimaISO();
}
function fechaToInputDate(isoStr: string): string {
  if (!isoStr) return todayIso();
  return fechaALimaISO(isoStr);
}

type Tab = 'deudas' | 'pagos' | 'ajustes';

@Component({
  selector: 'app-cuenta-corriente-detail',
  standalone: true,
  imports: [RouterModule, HistorialUnificadoPanelComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="mx-auto max-w-5xl p-4 md:p-6">

      <!-- Breadcrumb -->
      <nav class="mb-4 flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400">
        <a routerLink="/cuenta-corriente" class="hover:text-brand-500">Cuenta Corriente</a>
        <span>/</span>
        <span class="text-gray-800 dark:text-white">{{ persona()?.nombre || 'Detalle' }}</span>
      </nav>

      @if (cargando()) {
        <div class="flex h-64 items-center justify-center">
          <svg class="h-8 w-8 animate-spin text-brand-500" fill="none" viewBox="0 0 24 24">
            <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/>
          </svg>
        </div>
      } @else if (error()) {
        <p class="rounded-xl bg-red-50 p-4 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">
          {{ error() }}
        </p>
      } @else if (detalle()) {

        <!-- ── CABECERA PERSONA ────────────────────────────────────────────── -->
        <div class="mb-6 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
          <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex items-center gap-4">
              <div class="flex h-14 w-14 items-center justify-center rounded-full text-sm font-bold"
                   [class]="persona()!.tipo === 'socio'
                     ? 'bg-brand-100 text-brand-600 dark:bg-brand-900/40 dark:text-brand-300'
                     : 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-300'">
                {{ persona()!.tipo === 'socio' ? 'SC' : 'IQ' }}
              </div>
              <div>
                <div class="flex items-center gap-2">
                  <h2 class="text-xl font-bold text-gray-800 dark:text-white">
                    {{ persona()!.nombre }}
                  </h2>
                  <span class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                        [class]="persona()!.tipo === 'socio'
                          ? 'bg-brand-100 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300'
                          : 'bg-amber-100 text-amber-700 dark:bg-amber-900/40 dark:text-amber-300'">
                    {{ persona()!.tipo === 'socio' ? 'Socio' : 'Inquilino' }}
                  </span>
                </div>
                <p class="text-sm text-gray-400">
                  DNI {{ persona()!.dni }}
                  @if (persona()!.codigo_puesto) { · Puesto {{ persona()!.codigo_puesto }} }
                </p>
              </div>
            </div>

            <!-- Botones de acción (Caja puede abonar; Administrador gestiona cargos/ajustes) -->
            @if (authSvc.esCaja()) {
              <div class="flex flex-wrap gap-2">
                @if (authSvc.esAdmin()) {
                  <button (click)="abrirNuevoCargo()"
                          class="flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700
                                 transition hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300 dark:hover:bg-gray-700">
                    <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
                    </svg>
                    Nuevo Cargo
                  </button>
                }
                <button (click)="abrirNuevoAbono()"
                        class="flex items-center gap-1.5 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white
                               transition hover:bg-green-700">
                  <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M12 4v16m8-8H4"/>
                  </svg>
                  Nuevo Abono
                </button>
                @if (authSvc.esAdmin() && capSvc.ajustesSaldoHabilitado()) {
                  <button (click)="abrirAjustarSaldo()"
                          class="flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-semibold text-amber-800
                                 transition hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-300 dark:hover:bg-amber-900/50">
                    Ajustar Saldo
                  </button>
                }
              </div>
            }
          </div>
        </div>

        <!-- ── KPIs ──────────────────────────────────────────────────────── -->
        <div class="mb-6 grid grid-cols-2 gap-4 sm:grid-cols-4">
          <!-- Saldo a favor / en revisión -->
          <div class="rounded-2xl border p-4"
               [class]="persona()!.saldo_a_favor < -0.005
                 ? 'border-amber-300 bg-amber-50 dark:border-amber-700/60 dark:bg-amber-900/30'
                 : 'border-emerald-200 bg-emerald-50 dark:border-emerald-800/40 dark:bg-emerald-900/20'">
            <p class="text-xs font-medium"
               [class]="persona()!.saldo_a_favor < -0.005 ? 'text-amber-700 dark:text-amber-300' : 'text-emerald-600 dark:text-emerald-400'">
              {{ persona()!.saldo_a_favor < -0.005 ? 'Saldo en Revisión' : 'Saldo a Favor' }}
            </p>
            <p class="mt-1 text-2xl font-bold"
               [class]="persona()!.saldo_a_favor < -0.005 ? 'text-amber-800 dark:text-amber-200' : 'text-emerald-700 dark:text-emerald-300'">
              {{ formatSoles(persona()!.saldo_a_favor) }}
            </p>
            @if (persona()!.saldo_a_favor < -0.005) {
              <p class="mt-1 text-[11px] text-amber-700 dark:text-amber-300">
                Requiere regularización administrativa
              </p>
            }
          </div>
          <!-- Deuda total -->
          <div class="rounded-2xl border p-4"
               [class]="deudaTotal() > 0
                 ? 'border-red-200 bg-red-50 dark:border-red-800/40 dark:bg-red-900/20'
                 : 'border-green-200 bg-green-50 dark:border-green-800/40 dark:bg-green-900/20'">
            <p class="text-xs font-medium"
               [class]="deudaTotal() > 0 ? 'text-red-600 dark:text-red-400' : 'text-green-600 dark:text-green-400'">
              Deuda Pendiente
            </p>
            <p class="mt-1 text-2xl font-bold"
               [class]="deudaTotal() > 0 ? 'text-red-700 dark:text-red-300' : 'text-green-700 dark:text-green-300'">
              {{ formatSoles(deudaTotal()) }}
            </p>
          </div>
          <!-- Deudas activas -->
          <div class="rounded-2xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/30">
            <p class="text-xs font-medium text-gray-500 dark:text-gray-400">Deudas Activas</p>
            <p class="mt-1 text-2xl font-bold text-gray-800 dark:text-white">
              {{ deudasPendientes().length }}
            </p>
          </div>
          <!-- Pagos realizados -->
          <div class="rounded-2xl border border-gray-200 bg-gray-50 p-4 dark:border-gray-700 dark:bg-gray-700/30">
            <p class="text-xs font-medium text-gray-500 dark:text-gray-400">Pagos ERP Vigentes</p>
            <p class="mt-1 text-2xl font-bold text-gray-800 dark:text-white">
              {{ historialContadores().total > 0 ? historialContadores().erp_vigentes : pagosActivos().length }}
            </p>
            @if (historialContadores().erp_anulados > 0 || historialContadores().historicos_total > 0) {
              <p class="mt-1 text-[11px] text-gray-500 dark:text-gray-400">
                {{ historialContadores().erp_anulados }} anul. · {{ historialContadores().historicos_total }} hist.
              </p>
            }
          </div>
        </div>

        <!-- ── TABS ──────────────────────────────────────────────────────── -->
        <div class="rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-dark">
          <!-- Tab headers -->
          <div class="flex border-b border-gray-200 dark:border-gray-700">
            <button (click)="tab.set('deudas')"
                    class="flex items-center gap-2 px-6 py-4 text-sm font-medium transition border-b-2"
                    [class]="tab() === 'deudas'
                      ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                      : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'">
              Deudas Pendientes
              @if (deudasPendientes().length > 0) {
                <span class="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-600 dark:bg-red-900/30 dark:text-red-400">
                  {{ deudasPendientes().length }}
                </span>
              }
            </button>
            <button (click)="tab.set('pagos')"
                    class="flex items-center gap-2 px-6 py-4 text-sm font-medium transition border-b-2"
                    [class]="tab() === 'pagos'
                      ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                      : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'">
              Historial
              <span class="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                {{ historialContadores().total > 0 ? historialContadores().total : pagosActivos().length }}
              </span>
            </button>
            @if (capSvc.ajustesSaldoHabilitado()) {
              <button (click)="tab.set('ajustes')"
                      class="flex items-center gap-2 px-6 py-4 text-sm font-medium transition border-b-2"
                      [class]="tab() === 'ajustes'
                        ? 'border-brand-500 text-brand-600 dark:text-brand-400'
                        : 'border-transparent text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200'">
                Ajustes de Saldo
                @if (ajustesSaldo().length > 0) {
                  <span class="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-700 dark:bg-amber-900/30 dark:text-amber-300">
                    {{ ajustesSaldo().length }}
                  </span>
                }
              </button>
            }
          </div>

          <!-- ── TAB DEUDAS ─────────────────────────────────────────────── -->
          @if (tab() === 'deudas') {
            <div class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Concepto / Período</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Original</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Ya Pagado</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Saldo</th>
                    <th class="px-5 py-3 text-center text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Estado</th>
                    <th class="px-5 py-3 text-center text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Acciones</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                  @for (d of deudasPendientes(); track d.id) {
                    <tr class="bg-white dark:bg-gray-800">
                      <td class="px-5 py-3.5">
                        <p class="font-medium text-gray-800 dark:text-white">{{ d.concepto }}</p>
                        <p class="text-xs text-gray-400">
                          {{ formatPeriodo(d.periodo_anio, d.periodo_mes) }}@if (d.codigo_puesto) { · {{ d.codigo_puesto }}}
                        </p>
                      </td>
                      <td class="px-5 py-3.5 text-right text-gray-600 dark:text-gray-300">{{ formatSoles(d.monto) }}</td>
                      <td class="px-5 py-3.5 text-right text-green-600 dark:text-green-400">
                        {{ d.ya_pagado > 0 ? formatSoles(d.ya_pagado) : '—' }}
                      </td>
                      <td class="px-5 py-3.5 text-right font-bold text-red-600 dark:text-red-400">
                        {{ formatSoles(d.saldo_pendiente) }}
                      </td>
                      <td class="px-5 py-3.5 text-center">
                        <span class="rounded-full px-2.5 py-0.5 text-xs font-medium"
                              [class]="d.estado === 'Pagado'
                                ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400'
                                : d.ya_pagado > 0
                                  ? 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                  : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'">
                          {{ d.ya_pagado > 0 && d.estado !== 'Pagado' ? 'Parcial' : d.estado }}
                        </span>
                      </td>
                      <td class="px-5 py-3.5 text-center">
                        @if (authSvc.esAdmin()) {
                          <div class="flex items-center justify-center gap-1.5">
                            <button (click)="abrirModificarCargo(d)"
                                    class="rounded-lg border border-blue-200 px-3 py-1 text-xs font-medium text-blue-600
                                           hover:bg-blue-50 dark:border-blue-800 dark:text-blue-400 dark:hover:bg-blue-900/20">
                              Modificar
                            </button>
                            @if (d.ya_pagado === 0) {
                              <button (click)="confirmarAnularCargo(d)"
                                      class="rounded-lg border border-red-200 px-3 py-1 text-xs font-medium text-red-600
                                             hover:bg-red-50 dark:border-red-800 dark:text-red-400 dark:hover:bg-red-900/20">
                                Anular
                              </button>
                            }
                          </div>
                        } @else {
                          <span class="text-xs text-gray-400">Solo lectura</span>
                        }
                      </td>
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="6" class="py-10 text-center text-sm text-gray-400">
                        No hay deudas pendientes.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <!-- ── TAB AJUSTES DE SALDO ──────────────────────────────────── -->
          @if (tab() === 'ajustes') {
            <div class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Fecha Lima</th>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Actor</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Anterior</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Diferencia</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Resultante</th>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Motivo / Referencia</th>
                    @if (authSvc.esAdmin()) {
                      <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Acción</th>
                    }
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                  @for (a of ajustesSaldo(); track a.id) {
                    <tr class="bg-white dark:bg-gray-800">
                      <td class="px-5 py-3.5 text-xs text-gray-600 dark:text-gray-300">
                        {{ formatFechaHoraLima(a.created_at) }}
                      </td>
                      <td class="px-5 py-3.5 text-xs font-medium text-gray-800 dark:text-white">
                        {{ a.actor }}
                      </td>
                      <td class="px-5 py-3.5 text-right text-gray-600 dark:text-gray-300">
                        {{ formatSoles(a.saldo_anterior) }}
                      </td>
                      <td class="px-5 py-3.5 text-right font-semibold"
                          [class]="a.diferencia >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'">
                        {{ a.diferencia >= 0 ? '+' : '' }}{{ formatSoles(a.diferencia) }}
                      </td>
                      <td class="px-5 py-3.5 text-right font-bold text-gray-800 dark:text-white">
                        {{ formatSoles(a.saldo_resultante) }}
                      </td>
                      <td class="px-5 py-3.5">
                        <p class="text-xs text-gray-800 dark:text-gray-200">{{ a.motivo }}</p>
                        @if (a.referencia) {
                          <p class="text-[11px] text-gray-400">Ref: {{ a.referencia }}</p>
                        }
                        @if (a.ajuste_revertido_id) {
                          <p class="text-[11px] text-amber-600 dark:text-amber-400">Reversión de ajuste #{{ a.ajuste_revertido_id }}</p>
                        }
                      </td>
                      @if (authSvc.esAdmin()) {
                        <td class="px-5 py-3.5 text-right">
                          @if (!a.ya_revertido && !a.ajuste_revertido_id) {
                            <button (click)="abrirRevertirAjuste(a)"
                                    class="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-300">
                              Revertir ajuste
                            </button>
                          } @else if (a.ya_revertido) {
                            <span class="text-[11px] text-gray-400">Revertido</span>
                          }
                        </td>
                      }
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="6" class="py-10 text-center text-sm text-gray-400">
                        No hay ajustes de saldo registrados.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }

          <!-- ── TAB PAGOS / HISTORIAL UNIFICADO ───────────────────────── -->
          @if (tab() === 'pagos') {
            <div class="p-4">
              <app-historial-unificado-panel
                [registros]="historialUnificado()"
                [contadores]="historialContadores()"
                [loading]="historialUnificadoLoading()"
                [error]="historialUnificadoError()"
                [filtro]="filtroHistorial()"
                [pagina]="paginaHistorial()"
                [tamanoPagina]="tamanoPaginaHistorial"
                [puedeAnularErp]="authSvc.esAdmin()"
                [puedeEditarErp]="authSvc.esAdmin() && capSvc.gestionRecibosHabilitado()"
                [mostrarPdfErp]="false"
                (filtroChange)="onFiltroHistorialChange($event)"
                (paginaChange)="onPaginaHistorialChange($event)"
                (recargar)="onRecargarHistorial()"
                (editarPagoErp)="onEditarPagoErp($event)"
                (anularPagoErp)="onAnularPagoErp($event)"
              />
            </div>
          }

          <!-- ── TAB AJUSTES DE SALDO ──────────────────────────────────── -->
          @if (tab() === 'ajustes') {
            <div class="overflow-x-auto">
              <table class="w-full text-sm">
                <thead class="bg-gray-50 dark:bg-gray-700/50">
                  <tr>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Fecha Lima</th>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Actor</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Anterior</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Diferencia</th>
                    <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Resultante</th>
                    <th class="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Motivo / Referencia</th>
                    @if (authSvc.esAdmin()) {
                      <th class="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">Acción</th>
                    }
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                  @for (a of ajustesSaldo(); track a.id) {
                    <tr class="bg-white dark:bg-gray-800">
                      <td class="px-5 py-3.5 text-xs text-gray-600 dark:text-gray-300">
                        {{ formatFechaHoraLima(a.created_at) }}
                      </td>
                      <td class="px-5 py-3.5 text-xs font-medium text-gray-800 dark:text-white">
                        {{ a.actor }}
                      </td>
                      <td class="px-5 py-3.5 text-right text-gray-600 dark:text-gray-300">
                        {{ formatSoles(a.saldo_anterior) }}
                      </td>
                      <td class="px-5 py-3.5 text-right font-semibold"
                          [class]="a.diferencia >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'">
                        {{ a.diferencia >= 0 ? '+' : '' }}{{ formatSoles(a.diferencia) }}
                      </td>
                      <td class="px-5 py-3.5 text-right font-bold text-gray-800 dark:text-white">
                        {{ formatSoles(a.saldo_resultante) }}
                      </td>
                      <td class="px-5 py-3.5">
                        <p class="text-xs text-gray-800 dark:text-gray-200">{{ a.motivo }}</p>
                        @if (a.referencia) {
                          <p class="text-[11px] text-gray-400">Ref: {{ a.referencia }}</p>
                        }
                        @if (a.ajuste_revertido_id) {
                          <p class="text-[11px] text-amber-600 dark:text-amber-400">Reversión de ajuste #{{ a.ajuste_revertido_id }}</p>
                        }
                      </td>
                      @if (authSvc.esAdmin()) {
                        <td class="px-5 py-3.5 text-right">
                          @if (!a.ya_revertido && !a.ajuste_revertido_id) {
                            <button (click)="abrirRevertirAjuste(a)"
                                    class="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700 hover:bg-amber-100 dark:border-amber-700/60 dark:bg-amber-900/20 dark:text-amber-300">
                              Revertir ajuste
                            </button>
                          } @else if (a.ya_revertido) {
                            <span class="text-[11px] text-gray-400">Revertido</span>
                          }
                        </td>
                      }
                    </tr>
                  } @empty {
                    <tr>
                      <td colspan="6" class="py-10 text-center text-sm text-gray-400">
                        No hay ajustes de saldo registrados.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </div>

    <!-- ══════════════════════════════════════════════════════════════════════ -->
    <!-- MODALES                                                               -->
    <!-- ══════════════════════════════════════════════════════════════════════ -->

    <!-- Modal: Nuevo Cargo -->
    @if (modalCargo()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" (click)="cerrarModales()">
        <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-dark" (click)="$event.stopPropagation()">
          <h3 class="mb-4 text-base font-semibold text-gray-800 dark:text-white">Nuevo Cargo</h3>
          @if (errorModal()) {
            <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">{{ errorModal() }}</p>
          }
          <div class="space-y-4">
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Concepto *</label>
              <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="cargoForm().concepto_id ?? ''"
                      (change)="setCargoConcepto($event)">
                <option value="">Seleccionar concepto…</option>
                @for (c of conceptos(); track c.id) {
                  <option [value]="c.id">{{ c.nombre }}</option>
                }
              </select>
            </div>
            <div class="grid grid-cols-2 gap-3">
              <div>
                <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Año *</label>
                <input type="number" min="2000" max="2100" placeholder="2026"
                       class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="cargoForm().periodo_anio"
                       (input)="setCargoAnio($event)"/>
              </div>
              <div>
                <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Mes *</label>
                <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="cargoForm().periodo_mes"
                        (change)="setCargoMes($event)">
                  @for (m of mesesOpts; track m.v) {
                    <option [value]="m.v">{{ m.label }}</option>
                  }
                </select>
              </div>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Monto (S/) *</label>
              <input type="number" min="0.01" step="0.01" placeholder="0.00"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="cargoForm().monto || ''"
                     (input)="setCargoMonto($event)"/>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Observación</label>
              <input type="text" placeholder="Descripción del cargo…"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="cargoForm().observacion"
                     (input)="setCargoObservacion($event)"/>
            </div>
          </div>
          <div class="mt-5 flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            <button (click)="guardarCargo()" [disabled]="guardando()"
                    class="flex items-center gap-2 rounded-lg bg-brand-500 px-4 py-2 text-sm font-medium text-white hover:bg-brand-600 disabled:opacity-60">
              @if (guardando()) { Guardando… } @else { Crear Cargo }
            </button>
          </div>
        </div>
      </div>
    }

    <!-- Modal: Nuevo Abono -->
    @if (modalAbono()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" (click)="cerrarModales()">
        <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-dark" (click)="$event.stopPropagation()">
          <h3 class="mb-4 text-base font-semibold text-gray-800 dark:text-white">Nuevo Abono Manual</h3>
          @if (errorModal()) {
            <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">{{ errorModal() }}</p>
          }
          <div class="space-y-4">
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Aplicar a deuda *</label>
              <select class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="abonoForm().monto_deuda_id ?? ''"
                      (change)="setAbonoDeuda($event)">
                <option value="">Seleccionar deuda…</option>
                @for (d of deudasPendientes(); track d.id) {
                  <option [value]="d.id">
                    {{ d.concepto }} — {{ formatPeriodo(d.periodo_anio, d.periodo_mes) }} — {{ formatSoles(d.saldo_pendiente) }}
                  </option>
                }
              </select>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Monto (S/) *</label>
              <input type="number" min="0.01" step="0.01" placeholder="0.00"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="abonoForm().monto || ''"
                     (input)="setAbonoMonto($event)"/>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Método de pago</label>
              <div class="flex gap-2">
                <button (click)="setAbonoMetodo('Efectivo')"
                        class="flex-1 rounded-lg border py-2 text-sm font-medium transition"
                        [class]="abonoForm().metodo_pago === 'Efectivo'
                          ? 'border-brand-500 bg-brand-500 text-white'
                          : 'border-gray-300 text-gray-600 hover:border-brand-400 dark:border-gray-600 dark:text-gray-300'">
                  Efectivo
                </button>
                <button (click)="setAbonoMetodo('Transferencia')"
                        class="flex-1 rounded-lg border py-2 text-sm font-medium transition"
                        [class]="abonoForm().metodo_pago === 'Transferencia'
                          ? 'border-brand-500 bg-brand-500 text-white'
                          : 'border-gray-300 text-gray-600 hover:border-brand-400 dark:border-gray-600 dark:text-gray-300'">
                  Transferencia
                </button>
              </div>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">N.° Comprobante</label>
              <input type="text" placeholder="Número de recibo o referencia"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="abonoForm().comprobante"
                     (input)="setAbonoComprobante($event)"/>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Fecha de Pago *</label>
              <input type="date"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="abonoForm().fecha_pago"
                     (input)="setAbonoFecha($event)"/>
            </div>
          </div>
          <div class="mt-5 flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            <button (click)="guardarAbono()" [disabled]="guardando()"
                    class="flex items-center gap-2 rounded-lg bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-60">
              @if (guardando()) { Procesando… } @else { Registrar Abono }
            </button>
          </div>
        </div>
      </div>
    }

    <!-- Modal: Confirmar Anular Cargo -->
    @if (modalAnularCargo()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" (click)="cerrarModales()">
        <div class="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-dark" (click)="$event.stopPropagation()">
          <div class="mb-4 flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 dark:bg-red-900/30">
              <svg class="h-5 w-5 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/>
              </svg>
            </div>
            <div>
              <h3 class="text-base font-semibold text-gray-800 dark:text-white">¿Anular este cargo?</h3>
              <p class="text-sm text-gray-600 dark:text-gray-400">Esta acción es irreversible.</p>
            </div>
          </div>
          <div class="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800/40 dark:bg-red-900/20">
            <p class="text-sm text-red-700 dark:text-red-300">
              ¿Estás seguro que deseas anular la deuda de
              <strong>{{ formatSoles(modalAnularCargo()!.monto) }}</strong>
              por <strong>{{ modalAnularCargo()!.concepto }}</strong>
              del período <strong>{{ formatPeriodo(modalAnularCargo()!.periodo_anio, modalAnularCargo()!.periodo_mes) }}</strong>?
            </p>
          </div>
          <div class="mb-4">
            <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Motivo *</label>
            <input type="text" placeholder="Motivo de la anulación…"
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-red-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="motivoAnulacion()"
                   (input)="setMotivo($event)"/>
          </div>
          @if (errorModal()) {
            <p class="mb-3 text-sm text-red-600 dark:text-red-400">{{ errorModal() }}</p>
          }
          <div class="flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            <button (click)="ejecutarAnularCargo()" [disabled]="guardando()"
                    class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
              @if (guardando()) { Anulando… } @else { Sí, Anular Definitivamente }
            </button>
          </div>
        </div>
      </div>
    }

    <!-- Modal: Confirmar Anular Pago -->
    @if (modalAnularPago()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" (click)="cerrarModales()">
        <div class="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-dark" (click)="$event.stopPropagation()">
          <div class="mb-4 flex items-center gap-3">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 dark:bg-red-900/30">
              <svg class="h-5 w-5 text-red-600 dark:text-red-400" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z"/>
              </svg>
            </div>
            <div>
              <h3 class="text-base font-semibold text-gray-800 dark:text-white">¿Anular este pago?</h3>
              <p class="text-sm text-gray-600 dark:text-gray-400">La deuda volverá a estado Pendiente y se revertirá el saldo a favor.</p>
            </div>
          </div>
          <div class="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 dark:border-red-800/40 dark:bg-red-900/20">
            <p class="text-sm text-red-700 dark:text-red-300">
              ¿Estás seguro de anular el abono por
              <strong>{{ formatSoles(resumenPago(modalAnularPago()!).importeRecibo) }}</strong>
              @if (modalAnularPago()!.comprobante) {
                con recibo <strong>{{ modalAnularPago()!.comprobante }}</strong>
              }
              del <strong>{{ formatFecha(modalAnularPago()!.fecha_pago) }}</strong>?
            </p>
          </div>
          <div class="mb-4">
            <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Motivo *</label>
            <input type="text" placeholder="Motivo de la anulación…"
                   class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-red-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="motivoAnulacion()"
                   (input)="setMotivo($event)"/>
          </div>
          @if (errorModal()) {
            <p class="mb-3 text-sm text-red-600 dark:text-red-400">{{ errorModal() }}</p>
          }
          <div class="flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            <button (click)="ejecutarAnularPago()" [disabled]="guardando()"
                    class="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-60">
              @if (guardando()) { Anulando… } @else { Sí, Anular Definitivamente }
            </button>
          </div>
        </div>
      </div>
    }
    <!-- Modal: Modificar Cargo -->
    @if (modalModificarCargo()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" (click)="cerrarModales()">
        <div class="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-dark" (click)="$event.stopPropagation()">
          <h3 class="mb-4 text-base font-semibold text-gray-800 dark:text-white">Modificar Cargo</h3>
          <div class="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-700/40">
            <p class="text-sm font-medium text-gray-800 dark:text-white">{{ modalModificarCargo()!.concepto }}</p>
            <p class="text-xs text-gray-400">{{ formatPeriodo(modalModificarCargo()!.periodo_anio, modalModificarCargo()!.periodo_mes) }}</p>
            @if (modalModificarCargo()!.ya_pagado > 0) {
              <p class="mt-1 text-xs text-amber-600 dark:text-amber-400">
                Ya pagado: {{ formatSoles(modalModificarCargo()!.ya_pagado) }} — el nuevo monto no puede ser menor.
              </p>
            }
          </div>
          @if (errorModal()) {
            <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">{{ errorModal() }}</p>
          }
          <div class="space-y-4">
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Monto (S/) *</label>
              <input type="number" min="0.01" step="0.01"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="modificarCargoForm().monto || ''"
                     (input)="setModMonto($event)"/>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Observación</label>
              <input type="text" placeholder="Motivo de la corrección…"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="modificarCargoForm().observacion"
                     (input)="setModObservacion($event)"/>
            </div>
          </div>
          <div class="mt-5 flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            <button (click)="guardarModificarCargo()" [disabled]="guardando()"
                    class="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
              @if (guardando()) { Guardando… } @else { Guardar Cambios }
            </button>
          </div>
        </div>
      </div>
    }

    <!-- Modal: Editar Pago -->
    @if (modalEditarPago()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" (click)="cerrarModales()">
        <div class="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-gray-dark" (click)="$event.stopPropagation()">
          <h3 class="mb-4 text-base font-semibold text-gray-800 dark:text-white">Editar Pago</h3>
          <p class="mb-4 text-xs text-gray-400 dark:text-gray-400">
            Transacción: <span class="font-mono font-medium text-gray-600 dark:text-gray-300">{{ modalEditarPago()!.codigo_transaccion }}</span>
          </p>
          @if (errorModal()) {
            <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600 dark:bg-red-900/20 dark:text-red-400">{{ errorModal() }}</p>
          }
          <div class="space-y-4">
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">N.° Comprobante</label>
              <input type="text" placeholder="Número de recibo o referencia"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="editarPagoForm().comprobante"
                     (input)="setEditComprobante($event)"/>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Fecha de Pago *</label>
              <input type="date"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="editarPagoForm().fecha_pago"
                     (input)="setEditFecha($event)"/>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Motivo de corrección (mín. 5 caracteres) *</label>
              <input type="text" placeholder="Sustento de la modificación…"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="editarPagoForm().motivo"
                     (input)="setEditMotivo($event)"/>
            </div>
          </div>
          <div class="mt-5 flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            <button (click)="guardarEditPago()" [disabled]="guardando()"
                    class="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-60">
              @if (guardando()) { Guardando… } @else { Guardar Cambios }
            </button>
          </div>
        </div>
      </div>
    }

    <!-- ── MODAL: AJUSTAR SALDO A FAVOR ────────────────────────────────────── -->
    @if (modalAjusteSaldo()) {
      <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
        <div class="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-xl dark:border-gray-700 dark:bg-gray-dark">
          <h3 class="mb-1 text-base font-bold text-gray-800 dark:text-white">Ajustar Saldo a Favor</h3>
          <p class="mb-4 text-xs text-gray-500 dark:text-gray-400">
            Regularización auditada de saldo. Queda registrada en el libro de ajustes.
          </p>

          <div class="mb-4 grid grid-cols-3 gap-2 rounded-xl border border-gray-200 bg-gray-50 p-3 text-center dark:border-gray-700 dark:bg-gray-800/60">
            <div>
              <p class="text-[11px] text-gray-400">Actual</p>
              <p class="text-sm font-bold text-gray-800 dark:text-white">{{ formatSoles(persona()?.saldo_a_favor ?? 0) }}</p>
            </div>
            <div>
              <p class="text-[11px] text-gray-400">Diferencia</p>
              <p class="text-sm font-bold text-amber-600 dark:text-amber-400">
                {{ ajusteDiferenciaPreview() >= 0 ? '+' : '' }}{{ formatSoles(ajusteDiferenciaPreview()) }}
              </p>
            </div>
            <div>
              <p class="text-[11px] text-gray-400">Resultante</p>
              <p class="text-sm font-bold text-emerald-600 dark:text-emerald-400">{{ formatSoles(ajusteForm().saldo_objetivo) }}</p>
            </div>
          </div>

          @if (errorModal()) {
            <p class="mb-3 rounded-lg bg-red-50 px-3 py-2 text-xs text-red-600 dark:bg-red-900/30 dark:text-red-400">{{ errorModal() }}</p>
          }

          <div class="space-y-3">
            @if (!ajusteForm().ajuste_revertido_id) {
              <div class="flex gap-2">
                <button type="button" (click)="setAjusteModo('objetivo')"
                        class="flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
                        [class]="ajusteModo() === 'objetivo'
                          ? 'border-amber-500 bg-amber-500 text-white'
                          : 'border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300'">
                  Saldo objetivo (S/)
                </button>
                <button type="button" (click)="setAjusteModo('diferencia')"
                        class="flex-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition"
                        [class]="ajusteModo() === 'diferencia'
                          ? 'border-amber-500 bg-amber-500 text-white'
                          : 'border-gray-300 text-gray-600 dark:border-gray-600 dark:text-gray-300'">
                  Importe de ajuste (+/-)
                </button>
              </div>
            }
            @if (ajusteModo() === 'objetivo' || !!ajusteForm().ajuste_revertido_id) {
              <div>
                <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Nuevo saldo objetivo (S/) *</label>
                <input type="number" min="0" step="0.01"
                       [readonly]="!!ajusteForm().ajuste_revertido_id"
                       class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="ajusteForm().saldo_objetivo"
                       (input)="setAjusteObjetivo($event)"/>
                @if (ajusteForm().ajuste_revertido_id) {
                  <p class="mt-1 text-[11px] text-amber-600 dark:text-amber-400">
                    Reversión vinculada al ajuste #{{ ajusteForm().ajuste_revertido_id }} (importe inverso exacto calculado).
                  </p>
                }
              </div>
            } @else {
              <div>
                <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Importe de ajuste (+/- S/) *</label>
                <input type="number" step="0.01"
                       class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="ajusteImporteInput()"
                       (input)="setAjusteImporte($event)"/>
                <p class="mt-1 text-[11px] text-gray-400">Ej. +644.90 para pasar de -644.90 a 0.00, o -20.00 para reducir saldo.</p>
              </div>
            }
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Motivo / Sustento (mín. 10 caracteres) *</label>
              <textarea rows="3" placeholder="Ej. Regularización de saldo negativo histórico tras revisión de boletas…"
                        class="w-full rounded-lg border border-gray-300 bg-gray-50 p-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="ajusteForm().motivo"
                        (input)="setAjusteMotivo($event)"></textarea>
            </div>
            <div>
              <label class="mb-1 block text-sm font-medium text-gray-700 dark:text-gray-300">Referencia documental (opcional)</label>
              <input type="text" placeholder="Ej. ACTA-012-2026 / Informe Contabilidad"
                     class="h-10 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-sm text-gray-800 outline-none focus:border-brand-500 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="ajusteForm().referencia"
                     (input)="setAjusteReferencia($event)"/>
            </div>
          </div>

          @if (ajusteConfirmando()) {
            <div class="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700/60 dark:bg-amber-900/30 dark:text-amber-200">
              Confirme regularización administrativa: saldo actual <strong>{{ formatSoles(persona()?.saldo_a_favor ?? 0) }}</strong>
              → nuevo saldo <strong>{{ formatSoles(ajusteForm().saldo_objetivo) }}</strong>
              ({{ ajusteDiferenciaPreview() >= 0 ? '+' : '' }}{{ formatSoles(ajusteDiferenciaPreview()) }}).
              No genera ingreso en Caja ni recibo RIB.
            </div>
          }

          <div class="mt-5 flex justify-end gap-2">
            <button (click)="cerrarModales()"
                    class="rounded-lg border border-gray-300 px-4 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700">
              Cancelar
            </button>
            @if (!ajusteConfirmando()) {
              <button (click)="solicitarConfirmacionAjuste()" [disabled]="guardando()"
                      class="flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
                Revisar y Confirmar
              </button>
            } @else {
              <button (click)="ajusteConfirmando.set(false)" [disabled]="guardando()"
                      class="rounded-lg border border-amber-300 px-3 py-2 text-xs font-medium text-amber-800 hover:bg-amber-100 dark:border-amber-700 dark:text-amber-200">
                Volver
              </button>
              <button (click)="guardarAjusteSaldo()" [disabled]="guardando()"
                      class="flex items-center gap-2 rounded-lg bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60">
                @if (guardando()) { Guardando… } @else { Confirmar Ajuste }
              </button>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class CuentaCorrienteDetailComponent implements OnInit, OnDestroy {
  private readonly svc     = inject(CuentaCorrienteService);
  readonly authSvc         = inject(AuthService);
  readonly capSvc          = inject(CapacidadesSistemaService);
  private readonly historialUnificadoSvc = inject(HistorialUnificadoService);
  private readonly route   = inject(ActivatedRoute);
  private readonly router  = inject(Router);

  readonly formatSoles          = formatSoles;
  readonly resumenPago          = resumirPagoConSaldo;
  readonly formatPeriodo        = formatPeriodo;
  readonly formatFecha          = formatFecha;
  readonly formatFechaHoraLima  = (s: string) => formatearFechaTicketLima(s);
  readonly mesesOpts            = MESES_NOMBRES.slice(1).map((l, i) => ({ label: l, v: i + 1 }));

  // Estado
  readonly cargando     = signal(true);
  readonly error        = signal<string | null>(null);
  readonly detalle      = signal<PersonaDetalle | null>(null);
  readonly ajustesSaldo = signal<AjusteSaldoItem[]>([]);
  readonly historialUnificado        = signal<RegistroHistorialUnificado[]>([]);
  readonly historialContadores       = signal<ContadoresHistorialUnificado>(CONTADORES_VACIOS);
  readonly historialUnificadoLoading = signal(false);
  readonly historialUnificadoError   = signal<string | null>(null);
  readonly filtroHistorial           = signal<FiltroOrigenHistorial>('todos');
  readonly paginaHistorial           = signal<number>(1);
  readonly tamanoPaginaHistorial     = 50;
  private historialSeq               = 0;
  private detalleSeq                 = 0;
  private paramMapSub?: Subscription;
  private readonly onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible' && this.personaId) {
      void this.cargarHistorialUnificado();
    }
  };
  readonly tab          = signal<Tab>('deudas');
  readonly conceptos    = signal<{ id: number; nombre: string }[]>([]);

  // Modales
  readonly modalCargo       = signal(false);
  readonly modalAbono       = signal(false);
  readonly modalAjusteSaldo = signal(false);
  readonly modalAnularCargo = signal<DeudaItem | null>(null);
  readonly modalAnularPago  = signal<PagoResumen | null>(null);
  readonly motivoAnulacion  = signal('');
  readonly guardando        = signal(false);
  readonly errorModal       = signal<string | null>(null);

  // Formularios
  readonly cargoForm = signal<NuevoCargoForm>({
    concepto_id: null, periodo_anio: new Date().getFullYear(),
    periodo_mes: new Date().getMonth() + 1, monto: 0, observacion: '',
  });
  readonly abonoForm = signal<NuevoAbonoForm>({
    monto_deuda_id: null, monto: 0,
    metodo_pago: 'Efectivo', comprobante: '', observacion: '',
    fecha_pago: todayIso(),
  });

  // ── Editar pago ───────────────────────────────────────────────────────────
  readonly modalEditarPago = signal<PagoResumen | null>(null);
  readonly editarPagoForm  = signal<EditarPagoForm>({ comprobante: '', fecha_pago: todayIso(), motivo: '' });

  // ── Modificar cargo ───────────────────────────────────────────────────────
  readonly modalModificarCargo = signal<DeudaItem | null>(null);
  readonly modificarCargoForm  = signal<ModificarCargoForm>({ monto: 0, observacion: '' });

  // ── Ajustar saldo a favor ─────────────────────────────────────────────────
  readonly ajusteForm = signal<AjustarSaldoForm>({
    saldo_objetivo: 0,
    motivo: '',
    referencia: '',
    pago_vinculado_id: null,
  });
  readonly ajusteIdempotencyKey = signal<string | null>(null);
  readonly ajusteModo = signal<'objetivo' | 'diferencia'>('objetivo');
  readonly ajusteImporteInput = signal<number>(0);
  readonly ajusteConfirmando = signal(false);
  readonly ajusteDiferenciaPreview = computed(() => {
    const actual = Number(this.persona()?.saldo_a_favor ?? 0);
    const objetivo = Number(this.ajusteForm().saldo_objetivo ?? 0);
    return Math.round((objetivo - actual) * 100) / 100;
  });

  // Computed
  readonly persona          = computed(() => this.detalle()?.persona ?? null);
  readonly deudasPendientes = computed(() =>
    (this.detalle()?.deudas ?? []).filter(d => d.saldo_pendiente > 0),
  );
  readonly pagosActivos     = computed(() =>
    (this.detalle()?.pagos ?? []).filter(p => !p.anulado),
  );
  readonly deudaTotal       = computed(() =>
    this.deudasPendientes().reduce((s, d) => s + d.saldo_pendiente, 0),
  );

  private tipo!: TipoPersona;
  private personaId!: number;

  // ── Form event handlers (arrow functions not allowed in Angular templates) ──
  setCargoConcepto(ev: Event): void {
    const v = +(ev.target as HTMLSelectElement).value || null;
    this.cargoForm.update(f => ({ ...f, concepto_id: v }));
  }
  setCargoAnio(ev: Event): void {
    const v = +(ev.target as HTMLInputElement).value;
    this.cargoForm.update(f => ({ ...f, periodo_anio: v }));
  }
  setCargoMes(ev: Event): void {
    const v = +(ev.target as HTMLSelectElement).value;
    this.cargoForm.update(f => ({ ...f, periodo_mes: v }));
  }
  setCargoMonto(ev: Event): void {
    const v = +(ev.target as HTMLInputElement).value;
    this.cargoForm.update(f => ({ ...f, monto: v }));
  }
  setCargoObservacion(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.cargoForm.update(f => ({ ...f, observacion: v }));
  }
  setAbonoDeuda(ev: Event): void {
    const v = +(ev.target as HTMLSelectElement).value || null;
    if (this.abonoForm().monto_deuda_id === v) return;
    this.abonoForm.update(f => ({ ...f, monto_deuda_id: v }));
    this.renovarClaveAbono();
  }
  setAbonoMonto(ev: Event): void {
    const v = +(ev.target as HTMLInputElement).value;
    if (this.abonoForm().monto === v) return;
    this.abonoForm.update(f => ({ ...f, monto: v }));
    this.renovarClaveAbono();
  }
  setAbonoMetodo(metodo: 'Efectivo' | 'Transferencia'): void {
    if (this.abonoForm().metodo_pago === metodo) return;
    this.abonoForm.update(f => ({ ...f, metodo_pago: metodo }));
    this.renovarClaveAbono();
  }
  setAbonoComprobante(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    if (this.abonoForm().comprobante === v) return;
    this.abonoForm.update(f => ({ ...f, comprobante: v }));
    this.renovarClaveAbono();
  }
  setAbonoFecha(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    if (this.abonoForm().fecha_pago === v) return;
    this.abonoForm.update(f => ({ ...f, fecha_pago: v }));
    this.renovarClaveAbono();
  }
  setMotivo(ev: Event): void {
    this.motivoAnulacion.set((ev.target as HTMLInputElement).value);
  }
  setEditComprobante(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.editarPagoForm.update(f => ({ ...f, comprobante: v }));
  }
  setEditFecha(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.editarPagoForm.update(f => ({ ...f, fecha_pago: v }));
  }
  setEditMotivo(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.editarPagoForm.update(f => ({ ...f, motivo: v }));
  }
  setModMonto(ev: Event): void {
    const v = +(ev.target as HTMLInputElement).value;
    this.modificarCargoForm.update(f => ({ ...f, monto: v }));
  }
  setModObservacion(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.modificarCargoForm.update(f => ({ ...f, observacion: v }));
  }
  setAjusteObjetivo(ev: Event): void {
    const raw = parseFloat((ev.target as HTMLInputElement).value);
    const v = Number.isNaN(raw) || raw < 0 ? 0 : Math.round(raw * 100) / 100;
    const actual = Number(this.persona()?.saldo_a_favor ?? 0);
    this.ajusteForm.update(f => ({ ...f, saldo_objetivo: v }));
    this.ajusteImporteInput.set(Math.round((v - actual) * 100) / 100);
    this.ajusteConfirmando.set(false);
  }
  setAjusteModo(modo: 'objetivo' | 'diferencia'): void {
    this.ajusteModo.set(modo);
    this.ajusteConfirmando.set(false);
    if (modo === 'diferencia') {
      const actual = Number(this.persona()?.saldo_a_favor ?? 0);
      this.ajusteImporteInput.set(Math.round((this.ajusteForm().saldo_objetivo - actual) * 100) / 100);
    }
  }
  setAjusteImporte(ev: Event): void {
    const raw = parseFloat((ev.target as HTMLInputElement).value);
    const diff = Number.isNaN(raw) ? 0 : Math.round(raw * 100) / 100;
    const actual = Number(this.persona()?.saldo_a_favor ?? 0);
    const objetivo = Math.round((actual + diff) * 100) / 100;
    this.ajusteImporteInput.set(diff);
    this.ajusteForm.update(f => ({ ...f, saldo_objetivo: objetivo }));
    this.ajusteConfirmando.set(false);
  }
  setAjusteMotivo(ev: Event): void {
    const v = (ev.target as HTMLTextAreaElement).value;
    this.ajusteForm.update(f => ({ ...f, motivo: v }));
  }
  setAjusteReferencia(ev: Event): void {
    const v = (ev.target as HTMLInputElement).value;
    this.ajusteForm.update(f => ({ ...f, referencia: v }));
  }

  async ngOnInit(): Promise<void> {
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.onVisibilityChange);
    }
    void this.cargarConceptos();
    const paramMap$ = this.route.paramMap;
    if (paramMap$ && typeof paramMap$.subscribe === 'function') {
      this.paramMapSub = paramMap$.subscribe((pm) => {
        void this.aplicarCambioRuta(pm);
      });
    } else {
      await this.aplicarCambioRuta(this.route.snapshot.paramMap);
    }
  }

  private async aplicarCambioRuta(pm: ParamMap): Promise<void> {
    const tipoParam = pm.get('tipo');
    if (tipoParam !== 'socio' && tipoParam !== 'inquilino') {
      void this.router.navigate(['/cuenta-corriente']);
      return;
    }
    const idParam = Number(pm.get('id'));
    if (!Number.isInteger(idParam) || idParam <= 0) {
      void this.router.navigate(['/cuenta-corriente']);
      return;
    }
    this.detalleSeq++;
    this.historialSeq++;
    this.tipo = tipoParam;
    this.personaId = idParam;
    // Invalidar estado y modales de la identidad anterior inmediatamente
    this.modalCargo.set(false);
    this.modalAbono.set(false);
    this.modalAjusteSaldo.set(false);
    this.modalEditarPago.set(null);
    this.modalAnularPago.set(null);
    this.modalAnularCargo.set(null);
    this.modalModificarCargo.set(null);
    this.detalle.set(null);
    this.ajustesSaldo.set([]);
    this.historialUnificado.set([]);
    this.historialContadores.set(CONTADORES_VACIOS);
    this.filtroHistorial.set('todos');
    this.paginaHistorial.set(1);
    this.error.set(null);
    this.historialUnificadoError.set(null);
    await this.cargarDetalle();
  }

  ngOnDestroy(): void {
    this.paramMapSub?.unsubscribe();
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }
  }

  private async cargarDetalle(): Promise<void> {
    const seq = ++this.detalleSeq;
    const tipo = this.tipo;
    const personaId = this.personaId;
    this.cargando.set(true);
    this.error.set(null);
    void this.cargarHistorialUnificado();
    try {
      const caps = await this.capSvc.cargar();
      const d = await this.svc.obtenerDetalle(tipo, personaId);
      if (seq !== this.detalleSeq || this.tipo !== tipo || this.personaId !== personaId) return;
      this.detalle.set(d);
      if (caps.ajustes_saldo) {
        try {
          const aj = await this.svc.listarAjustesSaldo(tipo, personaId);
          if (seq !== this.detalleSeq || this.tipo !== tipo || this.personaId !== personaId) return;
          this.ajustesSaldo.set(aj);
        } catch (errAjustes: unknown) {
          if (seq !== this.detalleSeq) return;
          if (this.capSvc.esErrorFuncionAusente(errAjustes)) {
            await this.capSvc.cargar(true);
            this.ajustesSaldo.set([]);
            if (this.tab() === 'ajustes') {
              this.tab.set('deudas');
            }
          } else {
            throw errAjustes;
          }
        }
      } else {
        this.ajustesSaldo.set([]);
        if (this.tab() === 'ajustes') {
          this.tab.set('deudas');
        }
      }
    } catch (e: unknown) {
      if (seq !== this.detalleSeq) return;
      this.error.set(e instanceof Error ? e.message : 'Error al cargar el detalle');
    } finally {
      if (seq === this.detalleSeq) {
        this.cargando.set(false);
      }
    }
  }

  private async cargarConceptos(): Promise<void> {
    try {
      this.conceptos.set(await this.svc.obtenerConceptos());
    } catch { /* non-critical */ }
  }

  private async cargarHistorialUnificado(): Promise<void> {
    const seq = ++this.historialSeq;
    const tipo = this.tipo;
    const personaId = this.personaId;
    const filtro = this.filtroHistorial();
    const pagina = this.paginaHistorial();
    const offset = (pagina - 1) * this.tamanoPaginaHistorial;
    this.historialUnificadoLoading.set(true);
    this.historialUnificadoError.set(null);
    try {
      const unif = await this.historialUnificadoSvc.obtenerHistorial(
        tipo,
        personaId,
        filtro,
        this.tamanoPaginaHistorial,
        offset,
      );
      if (
        seq !== this.historialSeq
        || this.tipo !== tipo
        || this.personaId !== personaId
        || this.filtroHistorial() !== filtro
        || this.paginaHistorial() !== pagina
      ) {
        return;
      }
      this.historialUnificado.set(unif.registros);
      this.historialContadores.set(unif.contadores);
    } catch (e: unknown) {
      if (seq !== this.historialSeq) return;
      this.historialUnificadoError.set(e instanceof Error ? e.message : 'Error al cargar historial unificado');
    } finally {
      if (seq === this.historialSeq) {
        this.historialUnificadoLoading.set(false);
      }
    }
  }

  async onFiltroHistorialChange(filtro: FiltroOrigenHistorial): Promise<void> {
    this.filtroHistorial.set(filtro);
    this.paginaHistorial.set(1);
    await this.cargarHistorialUnificado();
  }

  async onPaginaHistorialChange(pagina: number): Promise<void> {
    this.paginaHistorial.set(Math.max(1, pagina));
    await this.cargarHistorialUnificado();
  }

  async onRecargarHistorial(): Promise<void> {
    await this.cargarHistorialUnificado();
  }

  private resolverPagoResumenErp(origenId: number): PagoResumen | null {
    const existente = this.detalle()?.pagos.find(p => p.id === origenId);
    if (existente) return existente;
    const reg = this.historialUnificado().find(r => r.origen === 'ERP' && r.origen_id === origenId);
    if (!reg) return null;
    return {
      id: reg.origen_id,
      codigo_transaccion: reg.documento_codigo,
      fecha_pago: reg.fecha_efectiva,
      monto_total: reg.importe,
      metodo_pago: reg.metodo_pago,
      comprobante: reg.referencia_bancaria ?? undefined,
      anulado: reg.anulado,
      motivo_anulacion: reg.motivo_anulacion ?? undefined,
      detalle: reg.conceptos.map(c => ({ concepto: c.concepto, monto_aplicado: c.monto })),
    };
  }

  onEditarPagoErp(origenId: number): void {
    const pg = this.resolverPagoResumenErp(origenId);
    if (pg) this.abrirEditarPago(pg);
  }

  onAnularPagoErp(origenId: number): void {
    const pg = this.resolverPagoResumenErp(origenId);
    if (pg) this.confirmarAnularPago(pg);
  }

  // ── Modales ────────────────────────────────────────────────────────────────
  abrirNuevoCargo(): void {
    this.errorModal.set(null);
    this.cargoForm.set({
      concepto_id: null, periodo_anio: new Date().getFullYear(),
      periodo_mes: new Date().getMonth() + 1, monto: 0, observacion: '',
    });
    this.modalCargo.set(true);
  }

  readonly abonoIdempotencyKey = signal<string | null>(null);
  readonly abonoFechaPagoISO = signal<string | null | undefined>(undefined);
  readonly abonoIntentoIncierto = signal(false);

  private nuevoUuidLocal(): string {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
  }

  private renovarClaveAbono(): void {
    this.abonoIdempotencyKey.set(this.nuevoUuidLocal());
    this.abonoFechaPagoISO.set(undefined);
    this.abonoIntentoIncierto.set(false);
  }

  abrirNuevoAbono(): void {
    this.errorModal.set(null);
    this.abonoForm.set({
      monto_deuda_id: null, monto: 0,
      metodo_pago: 'Efectivo', comprobante: '', observacion: '',
      fecha_pago: todayIso(),
    });
    this.renovarClaveAbono();
    this.modalAbono.set(true);
  }

  abrirEditarPago(pg: PagoResumen): void {
    this.errorModal.set(null);
    this.editarPagoForm.set({
      comprobante: pg.comprobante ?? '',
      fecha_pago:  fechaToInputDate(pg.fecha_pago),
      motivo:      '',
    });
    this.modalEditarPago.set(pg);
  }

  abrirModificarCargo(d: DeudaItem): void {
    this.errorModal.set(null);
    this.modificarCargoForm.set({ monto: d.monto, observacion: d.observacion ?? '' });
    this.modalModificarCargo.set(d);
  }

  confirmarAnularCargo(d: DeudaItem): void {
    this.motivoAnulacion.set('');
    this.errorModal.set(null);
    this.modalAnularCargo.set(d);
  }

  confirmarAnularPago(pg: PagoResumen): void {
    this.motivoAnulacion.set('');
    this.errorModal.set(null);
    this.modalAnularPago.set(pg);
  }

  cerrarModales(): void {
    if (this.guardando()) return;
    const habiaIntentoIncierto = this.modalAbono() && this.abonoIntentoIncierto();
    this.modalCargo.set(false);
    this.modalAbono.set(false);
    this.abonoFechaPagoISO.set(undefined);
    this.abonoIntentoIncierto.set(false);
    this.modalAjusteSaldo.set(false);
    this.modalAnularCargo.set(null);
    this.modalAnularPago.set(null);
    this.modalEditarPago.set(null);
    this.modalModificarCargo.set(null);
    this.errorModal.set(null);
    if (habiaIntentoIncierto) {
      void this.cargarDetalle();
    }
  }

  abrirAjustarSaldo(): void {
    this.errorModal.set(null);
    const actual = Number(this.persona()?.saldo_a_favor ?? 0);
    this.ajusteForm.set({
      saldo_objetivo: actual < 0 ? 0 : actual,
      motivo: '',
      referencia: '',
      pago_vinculado_id: null,
      ajuste_revertido_id: null,
    });
    this.ajusteIdempotencyKey.set(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    this.ajusteModo.set('objetivo');
    this.ajusteImporteInput.set(Math.round(( (actual < 0 ? 0 : actual) - actual) * 100) / 100);
    this.ajusteConfirmando.set(false);
    this.modalAjusteSaldo.set(true);
  }

  abrirRevertirAjuste(ajuste: AjusteSaldoItem): void {
    this.errorModal.set(null);
    const actual = Number(this.persona()?.saldo_a_favor ?? 0);
    const objetivo = Math.round((actual - Number(ajuste.diferencia)) * 100) / 100;
    this.ajusteForm.set({
      saldo_objetivo: objetivo,
      motivo: `Reversión compensatoria de ajuste #${ajuste.id}`,
      referencia: ajuste.referencia ?? `REV-AJUSTE-${ajuste.id}`,
      pago_vinculado_id: ajuste.pago_vinculado_id,
      ajuste_revertido_id: ajuste.id,
    });
    this.ajusteIdempotencyKey.set(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
    );
    this.ajusteModo.set('objetivo');
    this.ajusteImporteInput.set(Math.round((objetivo - actual) * 100) / 100);
    this.ajusteConfirmando.set(false);
    this.modalAjusteSaldo.set(true);
  }

  solicitarConfirmacionAjuste(): void {
    const p = this.persona();
    const form = this.ajusteForm();
    if (!p) return;
    if (!form.ajuste_revertido_id && form.saldo_objetivo < 0) {
      this.errorModal.set('El saldo resultante no puede ser negativo.');
      return;
    }
    if (Math.abs(this.ajusteDiferenciaPreview()) < 0.01) {
      this.errorModal.set('El saldo objetivo coincide con el saldo actual.');
      return;
    }
    if (form.motivo.trim().length < 10) {
      this.errorModal.set('El motivo debe tener al menos 10 caracteres.');
      return;
    }
    this.errorModal.set(null);
    this.ajusteConfirmando.set(true);
  }

  async guardarAjusteSaldo(): Promise<void> {
    if (this.guardando()) return;
    const p = this.persona();
    const form = this.ajusteForm();
    if (!p) return;
    if (!form.ajuste_revertido_id && form.saldo_objetivo < 0) {
      this.errorModal.set('El saldo objetivo no puede ser negativo.');
      return;
    }
    if (form.motivo.trim().length < 10) {
      this.errorModal.set('El motivo debe tener al menos 10 caracteres.');
      return;
    }
    if (!p.updated_at) {
      this.errorModal.set('No se encontró la marca de concurrencia (updated_at). Recargue la ficha.');
      return;
    }
    const key = this.ajusteIdempotencyKey() ?? (
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(16).slice(2)}`
    );
    this.ajusteIdempotencyKey.set(key);

    this.errorModal.set(null);
    this.guardando.set(true);
    try {
      await this.svc.ajustarSaldoFavor({
        tipo: this.tipo,
        personaId: this.personaId,
        form,
        expectedUpdatedAt: p.updated_at,
        idempotencyKey: key,
      });
      this.ajusteConfirmando.set(false);
      this.modalAjusteSaldo.set(false);
      await this.cargarDetalle();
      this.tab.set('ajustes');
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Error al registrar el ajuste';
      if (msg.toLowerCase().includes('modific') || msg.toLowerCase().includes('concurrencia')) {
        await this.cargarDetalle();
        this.ajusteConfirmando.set(false);
        this.errorModal.set(
          `El saldo cambió mientras revisaba la ficha (nuevo saldo actual: ${this.formatSoles(this.persona()?.saldo_a_favor ?? 0)}). Revise la diferencia y confirme nuevamente.`,
        );
      } else {
        this.errorModal.set(msg);
      }
    } finally {
      this.guardando.set(false);
    }
  }

  // ── Acciones ──────────────────────────────────────────────────────────────
  async guardarCargo(): Promise<void> {
    this.errorModal.set(null);
    this.guardando.set(true);
    try {
      await this.svc.crearCargo(
        this.tipo, this.personaId,
        this.persona()?.puesto_id ?? null,
        this.cargoForm(),
      );
      this.modalCargo.set(false);
      await this.cargarDetalle();
    } catch (e: unknown) {
      this.errorModal.set(e instanceof Error ? e.message : 'Error al crear el cargo');
    } finally {
      this.guardando.set(false);
    }
  }

  async guardarAbono(): Promise<void> {
    if (this.guardando()) return;
    const form = this.abonoForm();
    const key = this.abonoIdempotencyKey() ?? this.nuevoUuidLocal();
    this.abonoIdempotencyKey.set(key);

    let fechaEfectiva = this.abonoFechaPagoISO();
    if (fechaEfectiva === undefined) {
      fechaEfectiva = form.fecha_pago ? construirFechaPagoLimaISO(form.fecha_pago) : null;
      this.abonoFechaPagoISO.set(fechaEfectiva);
    }

    const deudaSel = this.deudasPendientes().find(d => d.id === form.monto_deuda_id);
    const puestoPago = deudaSel?.puesto_id ?? this.persona()?.puesto_id ?? null;

    this.errorModal.set(null);
    this.guardando.set(true);
    try {
      await this.svc.crearAbono(
        this.tipo, this.personaId,
        puestoPago,
        form,
        this.persona()?.saldo_a_favor ?? null,
        key,
        fechaEfectiva,
      );
      this.modalAbono.set(false);
      this.abonoIdempotencyKey.set(null);
      this.abonoFechaPagoISO.set(undefined);
      this.abonoIntentoIncierto.set(false);
      await this.cargarDetalle();
      this.tab.set('pagos');
    } catch (e: unknown) {
      const rawMsg = e instanceof Error ? e.message : 'Error al registrar el abono';
      const baseMsg = rawMsg.replace(/\.+$/, '');
      if (esEscrituraIncierta(e) ||
          (this.abonoIntentoIncierto() && e instanceof ErrorEscrituraCaja &&
            (e.tipo === 'concurrencia' || e.codigo === '57014'))) {
        this.abonoIntentoIncierto.set(true);
        this.errorModal.set(
          `Respuesta incierta (${baseMsg}). El pago pudo registrarse en el servidor: puede reintentar sin duplicar o cerrar esta ventana para verificar el historial antes de volver a cobrar.`,
        );
      } else {
        this.abonoIntentoIncierto.set(false);
        this.errorModal.set(`Operación rechazada: ${baseMsg}. No se registró ningún pago.`);
      }
    } finally {
      this.guardando.set(false);
    }
  }

  async guardarEditPago(): Promise<void> {
    const pg = this.modalEditarPago();
    if (!pg) return;
    if (this.editarPagoForm().motivo.trim().length < 5) {
      this.errorModal.set('El motivo de corrección es obligatorio (mínimo 5 caracteres).');
      return;
    }
    this.errorModal.set(null);  // limpiar error previo antes de reintentar
    this.guardando.set(true);
    try {
      await this.svc.editarPago(
        {
          id: pg.id,
          metodo_pago: pg.metodo_pago as 'Efectivo' | 'Transferencia',
          updated_at: pg.updated_at,
        },
        this.editarPagoForm(),
      );
      this.modalEditarPago.set(null);
      await this.cargarDetalle();
    } catch (e: unknown) {
      this.errorModal.set(e instanceof Error ? e.message : 'Error al editar el pago');
    } finally {
      this.guardando.set(false);
    }
  }

  async guardarModificarCargo(): Promise<void> {
    const d = this.modalModificarCargo();
    if (!d) return;
    this.errorModal.set(null);
    this.guardando.set(true);
    try {
      await this.svc.modificarCargo(d.id, this.modificarCargoForm(), d.ya_pagado);
      this.modalModificarCargo.set(null);
      await this.cargarDetalle();
    } catch (e: unknown) {
      this.errorModal.set(e instanceof Error ? e.message : 'Error al modificar el cargo');
    } finally {
      this.guardando.set(false);
    }
  }

  async ejecutarAnularCargo(): Promise<void> {
    const d = this.modalAnularCargo();
    if (!d || !this.motivoAnulacion().trim()) {
      this.errorModal.set('El motivo es requerido.');
      return;
    }
    this.guardando.set(true);
    this.errorModal.set(null);
    try {
      await this.svc.anularCargo(d.id, this.motivoAnulacion());
      this.modalAnularCargo.set(null);
      await this.cargarDetalle();
    } catch (e: unknown) {
      this.errorModal.set(e instanceof Error ? e.message : 'Error al anular el cargo');
    } finally {
      this.guardando.set(false);
    }
  }

  async ejecutarAnularPago(): Promise<void> {
    const pg = this.modalAnularPago();
    if (!pg || !this.motivoAnulacion().trim()) {
      this.errorModal.set('El motivo es requerido.');
      return;
    }
    this.guardando.set(true);
    this.errorModal.set(null);
    try {
      await this.svc.anularPago(pg.id, this.motivoAnulacion());
      this.modalAnularPago.set(null);
      await this.cargarDetalle();
    } catch (e: unknown) {
      this.errorModal.set(e instanceof Error ? e.message : 'Error al anular el pago');
    } finally {
      this.guardando.set(false);
    }
  }
}

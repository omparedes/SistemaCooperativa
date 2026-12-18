import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import * as XLSX from 'xlsx';
import { AuthService } from '../../../core/services/auth.service';
import {
  calcularResumenLineas,
  CandidatosErpResponse,
  ConceptoCatalogoItem,
  EstadoReciboHistorico,
  LineaReciboHistorico,
  PanelAvanceResponse,
  PersonaCatalogoItem,
  PuestoCatalogoItem,
  ReciboHistoricoResumen,
  ReporteIngresosHistoricosResponse,
  sugerirSiguienteNumeroFisico,
  TalonarioHistorico,
  TipoPagadorHistorico,
} from './recibos-historicos.model';
import { RecibosHistoricosService } from './recibos-historicos.service';

@Component({
  selector: 'app-recibos-historicos',
  standalone: true,
  imports: [CommonModule, DecimalPipe],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="mx-auto max-w-7xl space-y-5 p-4 md:p-6">
      <!-- Encabezado y separación explícita de Caja Digital -->
      <div class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
        <div>
          <h1 class="text-lg font-bold text-gray-800 dark:text-white">
            Recibos Físicos Históricos 2026 (FIN-002A)
          </h1>
          <p class="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Registro documental independiente: no consume correlativo RIB, no crea deudas artificiales ni altera la caja del día.
          </p>
        </div>
        <div class="flex flex-wrap gap-1.5">
          @for (t of tabs; track t.id) {
            <button type="button"
                    (click)="cambiarTab(t.id)"
                    [class]="tabActiva() === t.id
                      ? 'rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white'
                      : 'rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'">
              {{ t.label }}
            </button>
          }
        </div>
      </div>

      @if (errorGlobal()) {
        <div class="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-700 dark:border-red-700 dark:bg-red-900/30 dark:text-red-300">
          {{ errorGlobal() }}
        </div>
      }
      @if (mensajeOk()) {
        <div class="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs text-emerald-800 dark:border-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200">
          {{ mensajeOk() }}
        </div>
      }

      <!-- TAB 1: CAPTURA RÁPIDA -->
      @if (tabActiva() === 'captura') {
        <div class="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div class="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark lg:col-span-2">
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-sm font-bold text-gray-800 dark:text-white">
                Digitación Manual de Recibo Físico
              </h2>
              <span class="rounded-full bg-gray-100 px-2.5 py-0.5 font-mono text-[11px] text-gray-600 dark:bg-gray-700 dark:text-gray-300">
                Clave idempotencia activa
              </span>
            </div>

            @if (talonarios().length === 0) {
              <div class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                Aún no hay talonarios físicos configurados. Solicite al Administrador registrar al menos un talonario en la pestaña <strong>Panel de Avance</strong>.
              </div>
            }

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Talonario / Serie *</label>
                <select class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="talonarioId() ?? ''"
                        (change)="seleccionarTalonario($event)">
                  <option value="">-- Seleccionar --</option>
                  @for (tl of talonarios(); track tl.id) {
                    <option [value]="tl.id">{{ tl.codigo_talonario }} (Serie {{ tl.serie }} · {{ tl.ambito_numeracion }})</option>
                  }
                </select>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">N.° físico exacto (con ceros) *</label>
                <input type="text" placeholder="Ej. 000145 o A-000145"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="numeroFisico()"
                       (input)="numeroFisico.set(asValue($event))"/>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Fecha real del recibo *</label>
                <input type="date"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="fechaRecibo()"
                       (input)="fechaRecibo.set(asValue($event))"/>
              </div>
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Tipo de pagador *</label>
                <select class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="tipoPagador()"
                        (change)="cambiarTipoPagador(asValue($event))">
                  <option value="socio">Socio</option>
                  <option value="inquilino">Inquilino</option>
                  <option value="tercero">Tercero</option>
                </select>
              </div>

              @if (tipoPagador() !== 'tercero') {
                <div>
                  <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Buscar {{ tipoPagador() }} *</label>
                  <select class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="personaId() ?? ''"
                          (change)="personaId.set(asNumberOrNull($event))">
                    <option value="">-- Seleccionar --</option>
                    @for (p of personasFiltradas(); track p.id) {
                      <option [value]="p.id">{{ p.nombre }}</option>
                    }
                  </select>
                </div>
              } @else {
                <div>
                  <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Nombre tercero *</label>
                  <input type="text" placeholder="Razón social o nombre"
                         class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="terceroNombre()"
                         (input)="terceroNombre.set(asValue($event))"/>
                </div>
              }

              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Puesto / Almacén (contexto)</label>
                <select class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="puestoId() ?? ''"
                        (change)="puestoId.set(asNumberOrNull($event))">
                  <option value="">-- Sin puesto --</option>
                  @for (pu of puestos(); track pu.id) {
                    <option [value]="pu.id">Puesto {{ pu.codigo_puesto }}</option>
                  }
                </select>
              </div>
            </div>

            <!-- Líneas de detalle -->
            <div class="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
              <div class="flex items-center justify-between">
                <h3 class="text-xs font-bold text-gray-700 dark:text-gray-200">Líneas de concepto y método por línea</h3>
                <button type="button" (click)="agregarLinea()"
                        class="rounded-lg border border-brand-500 px-2.5 py-1 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-300">
                  + Agregar línea
                </button>
              </div>

              @for (l of lineas(); track $index) {
                <div class="grid grid-cols-1 gap-2 rounded-lg bg-gray-50 p-2.5 dark:bg-gray-800 sm:grid-cols-12">
                  <div class="sm:col-span-3">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Concepto *</label>
                    <select class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                            [value]="l.concepto_id ?? ''"
                            (change)="actualizarConceptoLinea($index, asNumberOrNull($event))">
                      <option value="">-- Otro / manual --</option>
                      @for (c of conceptos(); track c.id) {
                        <option [value]="c.id">{{ c.nombre }}</option>
                      }
                    </select>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Año / Mes</label>
                    <div class="flex gap-1">
                      <input type="number" min="2016" max="2030" placeholder="Año"
                             class="h-8 w-1/2 rounded border border-gray-300 bg-white px-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="l.periodo_anio ?? ''"
                             (input)="actualizarCampoLinea($index, 'periodo_anio', asNumberOrNull($event))"/>
                      <input type="number" min="1" max="12" placeholder="Mes"
                             class="h-8 w-1/2 rounded border border-gray-300 bg-white px-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="l.periodo_mes ?? ''"
                             (input)="actualizarCampoLinea($index, 'periodo_mes', asNumberOrNull($event))"/>
                    </div>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Importe (S/) *</label>
                    <input type="number" step="0.01" min="0.01"
                           class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-right font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                           [value]="l.monto"
                           (input)="actualizarCampoLinea($index, 'monto', asNumberOrZero($event))"/>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Método *</label>
                    <select class="h-8 w-full rounded border border-gray-300 bg-white px-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                            [value]="l.metodo_pago"
                            (change)="actualizarCampoLinea($index, 'metodo_pago', $any(asValue($event)))">
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia</option>
                    </select>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Ref. bancaria</label>
                    <input type="text" placeholder="N.° op."
                           [disabled]="l.metodo_pago !== 'Transferencia'"
                           class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-xs disabled:opacity-40 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                           [value]="l.referencia_bancaria ?? ''"
                           (input)="actualizarCampoLinea($index, 'referencia_bancaria', asValue($event))"/>
                  </div>
                  <div class="flex items-end justify-end sm:col-span-1">
                    @if (lineas().length > 1) {
                      <button type="button" (click)="quitarLinea($index)"
                              class="h-8 rounded border border-red-300 px-2 text-xs text-red-600 hover:bg-red-50">
                        ✕
                      </button>
                    }
                  </div>
                </div>
              }
            </div>

            <!-- Totales y alertas -->
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-gray-50 p-3 dark:bg-gray-800">
              <div class="flex flex-wrap gap-4 text-xs">
                <span>Efectivo: <strong class="font-mono">S/ {{ resumenLineas().efectivo | number:'1.2-2' }}</strong></span>
                <span>Transferencia: <strong class="font-mono">S/ {{ resumenLineas().transferencia | number:'1.2-2' }}</strong></span>
                <span>Total: <strong class="font-mono text-brand-600 dark:text-brand-300">S/ {{ resumenLineas().total | number:'1.2-2' }}</strong></span>
              </div>
              @if (resumenLineas().transferenciaSinReferencia) {
                <span class="rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  Transferencia sin referencia: quedará marcada para revisión
                </span>
              }
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Fuente del documento *</label>
                <input type="text"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="fuenteDocumento()"
                       (input)="fuenteDocumento.set(asValue($event))"/>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Estado inicial</label>
                <select class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="estadoInicial()"
                        (change)="estadoInicial.set($any(asValue($event)))">
                  <option value="REGISTRADO_PENDIENTE">Registrado (pendiente revisión)</option>
                  <option value="BORRADOR">Borrador</option>
                  <option value="OBSERVADO">Observado (evidencia incompleta)</option>
                  <option value="ANULADO">Anulado físicamente</option>
                </select>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Observación / Motivo anulación</label>
                <input type="text"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="observacion()"
                       (input)="observacion.set(asValue($event))"/>
              </div>
            </div>

            @if (auth.esAdmin()) {
              <div class="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 p-2.5 text-xs dark:border-gray-700">
                <label class="flex items-center gap-1.5 font-medium text-gray-700 dark:text-gray-200">
                  <input type="checkbox" [checked]="excepcionFecha()" (change)="excepcionFecha.set($any($event.target).checked)"/>
                  Excepción de fecha autorizada por Administrador
                </label>
                @if (excepcionFecha()) {
                  <input type="text" placeholder="Motivo de excepción de fecha (mín. 5 car.)"
                         class="h-8 flex-1 rounded border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="excepcionMotivo()"
                         (input)="excepcionMotivo.set(asValue($event))"/>
                }
              </div>
            }

            <div class="flex flex-wrap justify-end gap-2 pt-2">
              <button type="button" (click)="verificarDuplicados()" [disabled]="buscandoCand()"
                      class="rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200">
                {{ buscandoCand() ? 'Buscando...' : 'Verificar duplicados / candidatos ERP' }}
              </button>
              <button type="button" (click)="guardarRecibo(true)" [disabled]="guardando()"
                      class="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                {{ guardando() ? 'Guardando...' : 'Guardar y continuar siguiente' }}
              </button>
            </div>
          </div>

          <!-- Panel lateral de candidatos ERP y duplicados -->
          <div class="space-y-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
            <h3 class="text-sm font-bold text-gray-800 dark:text-white">Control de Duplicados y Candidatos ERP</h3>
            @if (!candidatos()) {
              <p class="text-xs text-gray-500 dark:text-gray-400">
                Pulse <strong>Verificar duplicados / candidatos ERP</strong> antes de confirmar si sospecha que el recibo ya fue cargado.
              </p>
            } @else {
              <div class="space-y-2 text-xs">
                <p class="font-semibold text-gray-700 dark:text-gray-200">En Recibos Históricos ({{ candidatos()!.duplicados_historicos.length }}):</p>
                @for (d of candidatos()!.duplicados_historicos; track d.id) {
                  <div class="rounded-lg border border-amber-300 bg-amber-50 p-2 dark:border-amber-700 dark:bg-amber-900/30">
                    <div class="font-mono font-bold">{{ d.serie_fisica }}-{{ d.numero_fisico }} · {{ d.tipo_coincidencia }}</div>
                    <div>{{ d.fecha_recibo }} · S/ {{ d.total_general | number:'1.2-2' }} · {{ d.estado }}</div>
                  </div>
                }
                <p class="pt-2 font-semibold text-gray-700 dark:text-gray-200">En Pagos Digitales ERP ({{ candidatos()!.candidatos_erp.length }}):</p>
                @for (c of candidatos()!.candidatos_erp; track c.pago_id) {
                  <div class="rounded-lg border border-blue-200 bg-blue-50 p-2 dark:border-blue-800 dark:bg-blue-900/30">
                    <div class="font-mono font-bold">#{{ c.pago_id }} · {{ c.codigo_transaccion }}</div>
                    <div>{{ c.fecha_lima }} · S/ {{ c.monto_total | number:'1.2-2' }} · {{ c.metodo_pago }}</div>
                    <div class="text-[11px] text-gray-600 dark:text-gray-300">{{ c.confianza }} {{ c.anulado ? '(ANULADO)' : '' }}</div>
                  </div>
                }
              </div>
            }
          </div>
        </div>
      }

      <!-- TAB 2: BÚSQUEDA Y REVISIÓN -->
      @if (tabActiva() === 'revision') {
        <div class="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
          <div class="grid grid-cols-1 gap-2 sm:grid-cols-6">
            <input type="date" class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroDesde()" (input)="filtroDesde.set(asValue($event))"/>
            <input type="date" class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroHasta()" (input)="filtroHasta.set(asValue($event))"/>
            <input type="text" placeholder="N.° físico o pagador..." class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroTexto()" (input)="filtroTexto.set(asValue($event))"/>
            <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    [value]="filtroEstado()" (change)="filtroEstado.set(asValue($event))">
              <option value="">Todos los estados</option>
              <option value="BORRADOR">BORRADOR</option>
              <option value="REGISTRADO_PENDIENTE">REGISTRADO_PENDIENTE</option>
              <option value="OBSERVADO">OBSERVADO</option>
              <option value="CONCILIADO_EXISTENTE">CONCILIADO_EXISTENTE</option>
              <option value="RECONOCIDO_FALTANTE">RECONOCIDO_FALTANTE</option>
              <option value="ANULADO">ANULADO</option>
            </select>
            <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                    [value]="filtroMetodo()" (change)="filtroMetodo.set(asValue($event))">
              <option value="">Todos métodos</option>
              <option value="Efectivo">Efectivo</option>
              <option value="Transferencia">Transferencia</option>
            </select>
            <button type="button" (click)="buscarRecibos()"
                    class="h-9 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white hover:bg-brand-700">
              Buscar
            </button>
          </div>

          <div class="overflow-x-auto">
            <table class="w-full text-left text-xs">
              <thead>
                <tr class="border-b border-gray-200 text-gray-500 dark:border-gray-700">
                  <th class="py-2 pr-2">Talonario / N.°</th>
                  <th class="py-2 pr-2">Fecha Recibo</th>
                  <th class="py-2 pr-2">Pagador / Puesto</th>
                  <th class="py-2 pr-2">Atribución</th>
                  <th class="py-2 pr-2 text-right">Total</th>
                  <th class="py-2 pr-2">Estado</th>
                  <th class="py-2 pr-2">Operador</th>
                  <th class="py-2 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody>
                @for (r of listaRecibos(); track r.id) {
                  <tr class="border-b border-gray-100 dark:border-gray-800">
                    <td class="py-2 pr-2 font-mono font-semibold">{{ r.codigo_talonario }} · {{ r.serie_fisica }}-{{ r.numero_fisico }}</td>
                    <td class="py-2 pr-2">{{ r.fecha_recibo }}</td>
                    <td class="py-2 pr-2">{{ r.pagador_nombre }} {{ r.numero_puesto ? '(Pto ' + r.numero_puesto + ')' : '' }}</td>
                    <td class="py-2 pr-2">{{ r.atribucion_estado }}</td>
                    <td class="py-2 pr-2 text-right font-mono">S/ {{ r.total_general | number:'1.2-2' }}</td>
                    <td class="py-2 pr-2">
                      <span class="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold dark:bg-gray-700">{{ r.estado }}</span>
                    </td>
                    <td class="py-2 pr-2">{{ r.operador_nombre ?? '-' }}</td>
                    <td class="py-2 text-right">
                      <button type="button" (click)="abrirDetalle(r.id)"
                              class="rounded border border-brand-500 px-2 py-1 text-[11px] font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-300">
                        Ver / Revisar
                      </button>
                    </td>
                  </tr>
                } @empty {
                  <tr>
                    <td colspan="8" class="py-6 text-center text-gray-400">No hay registros históricos con los filtros actuales.</td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      }

      <!-- TAB 3: PANEL DE AVANCE -->
      @if (tabActiva() === 'panel') {
        <div class="space-y-4">
          <div class="flex flex-wrap items-end gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
            <div>
              <label class="mb-1 block text-xs text-gray-500">Dimensión temporal</label>
              <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="panelModoFecha()" (change)="panelModoFecha.set($any(asValue($event)))">
                <option value="original">Fecha original del documento</option>
                <option value="digitacion">Fecha de digitación (Lima)</option>
              </select>
            </div>
            <div>
              <label class="mb-1 block text-xs text-gray-500">Talonario</label>
              <select class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="panelTalonarioId() ?? ''" (change)="panelTalonarioId.set(asNumberOrNull($event))">
                <option value="">Todos</option>
                @for (tl of talonarios(); track tl.id) {
                  <option [value]="tl.id">{{ tl.codigo_talonario }}</option>
                }
              </select>
            </div>
            <div>
              <label class="mb-1 block text-xs text-gray-500">Mes meta (opcional)</label>
              <input type="number" min="1" max="12" placeholder="Todos"
                     class="h-9 w-24 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="panelMesMeta() ?? ''" (input)="panelMesMeta.set(asNumberOrNull($event))"/>
            </div>
            <button type="button" (click)="cargarPanelAvance()"
                    class="h-9 rounded-lg bg-brand-600 px-4 text-xs font-semibold text-white hover:bg-brand-700">
              Actualizar panel
            </button>
          </div>

          @if (panel(); as p) {
            @if (p.excede_esperado) {
              <div class="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                Alerta: la cantidad de documentos capturados ({{ p.total_documentos }}) supera el total esperado ({{ p.cantidad_esperada }}). Revise el inventario físico.
              </div>
            }

            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div class="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-dark">
                <div class="text-xs text-gray-500">Documentos distintos</div>
                <div class="mt-1 text-xl font-bold text-gray-800 dark:text-white">{{ p.total_documentos }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-dark">
                <div class="text-xs text-gray-500">Esperado / Avance</div>
                <div class="mt-1 text-xl font-bold text-brand-600 dark:text-brand-300">
                  @if (p.cantidad_esperada !== null) {
                    {{ p.porcentaje_captura | number:'1.2-2' }}% ({{ p.total_documentos }} / {{ p.cantidad_esperada }})
                  } @else {
                    Por determinar
                  }
                </div>
              </div>
              <div class="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-dark">
                <div class="text-xs text-gray-500">Conciliados / Faltantes rec.</div>
                <div class="mt-1 text-xl font-bold text-emerald-600">{{ p.conciliados }} / {{ p.reconocidos_faltantes }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-dark">
                <div class="text-xs text-gray-500">Pendientes / Observados / Anulados</div>
                <div class="mt-1 text-xl font-bold text-amber-600">{{ p.pendientes_revision }} / {{ p.observados }} / {{ p.anulados }}</div>
              </div>
            </div>

            @if (p.faltantes_numeracion.length > 0) {
              <div class="rounded-xl border border-gray-200 bg-white p-4 text-xs dark:border-gray-700 dark:bg-gray-dark">
                <strong>Faltantes detectados en rango numérico del talonario:</strong>
                <span class="ml-2 font-mono text-gray-600 dark:text-gray-300">{{ p.faltantes_numeracion.slice(0, 50).join(', ') }}</span>
              </div>
            }
          }

          @if (auth.esAdmin()) {
            <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <!-- Alta rápida talonario -->
              <div class="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-dark">
                <h3 class="text-xs font-bold text-gray-800 dark:text-white">Configurar Talonario Físico (Administrador)</h3>
                <div class="grid grid-cols-2 gap-2">
                  <input type="text" placeholder="Código (ej. TAL-2026-S1)" class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="nuevoTalCodigo()" (input)="nuevoTalCodigo.set(asValue($event))"/>
                  <input type="text" placeholder="Serie (ej. 001)" class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="nuevoTalSerie()" (input)="nuevoTalSerie.set(asValue($event))"/>
                  <input type="date" class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="nuevoTalInicio()" (input)="nuevoTalInicio.set(asValue($event))"/>
                  <input type="date" class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="nuevoTalCorte()" (input)="nuevoTalCorte.set(asValue($event))"/>
                </div>
                <button type="button" (click)="crearTalonario()"
                        class="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">
                  Guardar Talonario
                </button>
              </div>

              <!-- Alta meta avance -->
              <div class="space-y-2 rounded-2xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-dark">
                <h3 class="text-xs font-bold text-gray-800 dark:text-white">Confirmar Meta de Avance / Cierre Referencia</h3>
                <div class="grid grid-cols-2 gap-2">
                  <input type="number" placeholder="Cantidad esperada" class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="metaCantidad()" (input)="metaCantidad.set(asNumberOrZero($event))"/>
                  <input type="number" step="0.01" placeholder="Monto cierre ref. (opc.)" class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="metaCierre() ?? ''" (input)="metaCierre.set(asNumberOrNull($event))"/>
                  <input type="text" placeholder="Fuente confirmación *" class="col-span-2 h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="metaFuente()" (input)="metaFuente.set(asValue($event))"/>
                </div>
                <button type="button" (click)="guardarMeta()"
                        class="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">
                  Guardar Meta
                </button>
              </div>
            </div>
          }
        </div>
      }

      <!-- TAB 4: REPORTE DE INGRESOS HISTÓRICOS -->
      @if (tabActiva() === 'reporte') {
        <div class="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
          <div class="flex flex-wrap items-end gap-3">
            <div>
              <label class="mb-1 block text-xs text-gray-500">Desde</label>
              <input type="date" class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700"
                     [value]="repDesde()" (input)="repDesde.set(asValue($event))"/>
            </div>
            <div>
              <label class="mb-1 block text-xs text-gray-500">Hasta</label>
              <input type="date" class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700"
                     [value]="repHasta()" (input)="repHasta.set(asValue($event))"/>
            </div>
            <button type="button" (click)="cargarReporte()"
                    class="h-9 rounded-lg bg-brand-600 px-4 text-xs font-semibold text-white">
              Generar Reporte
            </button>
            @if (reporte()) {
              <button type="button" (click)="exportarExcel()"
                      class="h-9 rounded-lg border border-emerald-600 px-4 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 dark:text-emerald-300">
                Exportar Excel (.xlsx)
              </button>
            }
          </div>

          @if (reporte(); as rep) {
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-4">
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Digital ERP</div>
                <div class="text-lg font-bold">S/ {{ rep.digital_erp.total | number:'1.2-2' }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Histórico Faltante Reconocido</div>
                <div class="text-lg font-bold text-emerald-600">S/ {{ rep.historico_reconocido_faltante.total | number:'1.2-2' }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Provisional Pendiente (excluido)</div>
                <div class="text-lg font-bold text-amber-600">S/ {{ rep.historico_provisional_pendiente.total | number:'1.2-2' }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Consolidado Verificado</div>
                <div class="text-lg font-bold text-brand-600">S/ {{ rep.consolidado_verificado | number:'1.2-2' }}</div>
              </div>
            </div>
          }
        </div>
      }

      <!-- MODAL DETALLE Y REVISIÓN -->
      @if (detalleActual(); as det) {
        <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div class="max-h-[90vh] w-full max-w-3xl space-y-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl dark:bg-gray-dark">
            <div class="flex items-center justify-between border-b border-gray-200 pb-3 dark:border-gray-700">
              <div>
                <p class="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                  COPIA DE REGISTRO HISTÓRICO — NO ES RECIBO DIGITAL
                </p>
                <h3 class="text-base font-bold text-gray-800 dark:text-white">
                  {{ det.cabecera.serie_fisica }}-{{ det.cabecera.numero_fisico }} · {{ det.cabecera.pagador_nombre }}
                </h3>
              </div>
              <div class="flex gap-2">
                <button type="button" (click)="imprimirCopiaHistorica()"
                        class="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold">
                  Imprimir Copia
                </button>
                <button type="button" (click)="detalleActual.set(null)"
                        class="rounded-lg border border-gray-300 px-3 py-1.5 text-xs">
                  Cerrar
                </button>
              </div>
            </div>

            <div class="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div>Fecha recibo: <strong>{{ det.cabecera.fecha_recibo }}</strong></div>
              <div>Estado: <strong>{{ det.cabecera.estado }}</strong></div>
              <div>Atribución: <strong>{{ det.cabecera.atribucion_estado }}</strong></div>
              <div>Total: <strong>S/ {{ det.cabecera.total_general | number:'1.2-2' }}</strong></div>
            </div>

            <table class="w-full text-left text-xs">
              <thead>
                <tr class="border-b text-gray-500">
                  <th class="py-1">Concepto</th>
                  <th class="py-1">Período</th>
                  <th class="py-1">Método / Ref</th>
                  <th class="py-1 text-right">Importe</th>
                </tr>
              </thead>
              <tbody>
                @for (l of det.detalle; track l.id) {
                  <tr class="border-b border-gray-100 dark:border-gray-800">
                    <td class="py-1">{{ l.concepto_descripcion }}</td>
                    <td class="py-1">{{ l.periodo_anio || '-' }}/{{ l.periodo_mes || '-' }}</td>
                    <td class="py-1">{{ l.metodo_pago }} {{ l.referencia_bancaria ? '(' + l.referencia_bancaria + ')' : '' }}</td>
                    <td class="py-1 text-right font-mono">S/ {{ l.monto | number:'1.2-2' }}</td>
                  </tr>
                }
              </tbody>
            </table>

            @if (auth.esAdmin()) {
              <div class="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <h4 class="text-xs font-bold">Revisión / Conciliación (Administrador)</h4>
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <select class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                          [value]="revEstado()" (change)="revEstado.set($any(asValue($event)))">
                    <option value="RECONOCIDO_FALTANTE">RECONOCIDO_FALTANTE</option>
                    <option value="CONCILIADO_EXISTENTE">CONCILIADO_EXISTENTE</option>
                    <option value="OBSERVADO">OBSERVADO</option>
                    <option value="REGISTRADO_PENDIENTE">REGISTRADO_PENDIENTE</option>
                    <option value="ANULADO">ANULADO</option>
                  </select>
                  <input type="number" placeholder="ID Pago ERP (si concilia)"
                         class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="revPagoErpId() ?? ''" (input)="revPagoErpId.set(asNumberOrNull($event))"/>
                  <input type="text" placeholder="Evidencia conciliación"
                         class="h-8 rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                         [value]="revEvidencia()" (input)="revEvidencia.set(asValue($event))"/>
                </div>
                <input type="text" placeholder="Motivo obligatorio (mín. 5 car.)"
                       class="h-8 w-full rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                       [value]="revMotivo()" (input)="revMotivo.set(asValue($event))"/>
                <div class="flex justify-end">
                  <button type="button" (click)="aplicarRevision()"
                          class="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white">
                    Confirmar cambio de estado
                  </button>
                </div>
              </div>
            }

            <div class="space-y-1 text-xs">
              <div class="font-bold">Historial de versiones ({{ det.versiones.length }})</div>
              @for (v of det.versiones; track v.id) {
                <div class="rounded bg-gray-50 px-2.5 py-1.5 dark:bg-gray-800">
                  v{{ v.version_numero }} · {{ v.tipo_evento }} ({{ v.estado_anterior ?? '-' }} → {{ v.estado_nuevo }}) · {{ v.motivo }} · {{ v.actor_nombre ?? '-' }}
                </div>
              }
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class RecibosHistoricosComponent implements OnInit {
  private readonly svc = inject(RecibosHistoricosService);
  readonly auth = inject(AuthService);

  readonly tabs: Array<{ id: 'captura' | 'revision' | 'panel' | 'reporte'; label: string }> = [
    { id: 'captura', label: 'Captura Rápida' },
    { id: 'revision', label: 'Búsqueda y Revisión' },
    { id: 'panel', label: 'Panel de Avance' },
    { id: 'reporte', label: 'Reporte Histórico' },
  ];

  readonly tabActiva = signal<'captura' | 'revision' | 'panel' | 'reporte'>('captura');
  readonly errorGlobal = signal<string | null>(null);
  readonly mensajeOk = signal<string | null>(null);
  readonly guardando = signal(false);
  readonly buscandoCand = signal(false);

  readonly talonarios = signal<TalonarioHistorico[]>([]);
  readonly conceptos = signal<ConceptoCatalogoItem[]>([]);
  readonly personas = signal<PersonaCatalogoItem[]>([]);
  readonly puestos = signal<PuestoCatalogoItem[]>([]);

  // Captura
  readonly talonarioId = signal<number | null>(null);
  readonly numeroFisico = signal('');
  readonly fechaRecibo = signal('2026-01-02');
  readonly tipoPagador = signal<TipoPagadorHistorico>('socio');
  readonly personaId = signal<number | null>(null);
  readonly terceroNombre = signal('');
  readonly puestoId = signal<number | null>(null);
  readonly fuenteDocumento = signal('Talonario físico');
  readonly estadoInicial = signal<EstadoReciboHistorico>('REGISTRADO_PENDIENTE');
  readonly observacion = signal('');
  readonly excepcionFecha = signal(false);
  readonly excepcionMotivo = signal('');
  readonly idempotencyKey = signal(this.nuevaUuid());
  readonly lineas = signal<LineaReciboHistorico[]>([this.lineaVacia()]);
  readonly candidatos = signal<CandidatosErpResponse | null>(null);

  readonly personasFiltradas = computed(() => {
    const t = this.tipoPagador();
    if (t === 'tercero') return [];
    return this.personas().filter(p => p.tipo === t);
  });

  readonly resumenLineas = computed(() => calcularResumenLineas(this.lineas()));

  // Búsqueda y revisión
  readonly filtroDesde = signal('2026-01-01');
  readonly filtroHasta = signal('2026-12-31');
  readonly filtroTexto = signal('');
  readonly filtroEstado = signal('');
  readonly filtroMetodo = signal('');
  readonly listaRecibos = signal<ReciboHistoricoResumen[]>([]);
  readonly detalleActual = signal<Awaited<ReturnType<RecibosHistoricosService['obtenerDetalle']>> | null>(null);
  readonly revEstado = signal<EstadoReciboHistorico>('RECONOCIDO_FALTANTE');
  readonly revPagoErpId = signal<number | null>(null);
  readonly revEvidencia = signal('');
  readonly revMotivo = signal('');

  // Panel de avance y configuración
  readonly panelModoFecha = signal<'original' | 'digitacion'>('original');
  readonly panelTalonarioId = signal<number | null>(null);
  readonly panelMesMeta = signal<number | null>(null);
  readonly panel = signal<PanelAvanceResponse | null>(null);
  readonly nuevoTalCodigo = signal('');
  readonly nuevoTalSerie = signal('');
  readonly nuevoTalInicio = signal('2026-01-01');
  readonly nuevoTalCorte = signal('');
  readonly metaCantidad = signal(100);
  readonly metaCierre = signal<number | null>(null);
  readonly metaFuente = signal('');

  // Reporte
  readonly repDesde = signal('2026-01-01');
  readonly repHasta = signal('2026-12-31');
  readonly reporte = signal<ReporteIngresosHistoricosResponse | null>(null);

  async ngOnInit(): Promise<void> {
    try {
      const [cats, tals] = await Promise.all([this.svc.cargarCatalogos(), this.svc.listarTalonarios()]);
      this.conceptos.set(cats.conceptos);
      this.personas.set(cats.personas);
      this.puestos.set(cats.puestos);
      this.talonarios.set(tals);
      if (tals.length > 0 && !this.talonarioId()) {
        this.talonarioId.set(tals[0].id);
        this.numeroFisico.set(sugerirSiguienteNumeroFisico(tals[0].ultimo_numero_fisico));
      }
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error cargando catálogos históricos.');
    }
  }

  cambiarTab(id: 'captura' | 'revision' | 'panel' | 'reporte'): void {
    this.tabActiva.set(id);
    this.errorGlobal.set(null);
    if (id === 'revision' && this.listaRecibos().length === 0) void this.buscarRecibos();
    if (id === 'panel' && !this.panel()) void this.cargarPanelAvance();
    if (id === 'reporte' && !this.reporte()) void this.cargarReporte();
  }

  seleccionarTalonario(ev: Event): void {
    const id = this.asNumberOrNull(ev);
    this.talonarioId.set(id);
    const tl = this.talonarios().find(t => t.id === id);
    if (tl?.ultimo_numero_fisico) {
      this.numeroFisico.set(sugerirSiguienteNumeroFisico(tl.ultimo_numero_fisico));
    }
  }

  cambiarTipoPagador(tipo: string): void {
    this.tipoPagador.set(tipo as TipoPagadorHistorico);
    this.personaId.set(null);
  }

  agregarLinea(): void {
    this.lineas.update(arr => [...arr, this.lineaVacia()]);
  }

  quitarLinea(idx: number): void {
    this.lineas.update(arr => arr.filter((_, i) => i !== idx));
  }

  actualizarConceptoLinea(idx: number, conceptoId: number | null): void {
    const c = this.conceptos().find(x => x.id === conceptoId);
    this.lineas.update(arr =>
      arr.map((l, i) => (i === idx ? { ...l, concepto_id: conceptoId, concepto_descripcion: c?.nombre ?? l.concepto_descripcion } : l)),
    );
  }

  actualizarCampoLinea<K extends keyof LineaReciboHistorico>(idx: number, campo: K, valor: LineaReciboHistorico[K]): void {
    this.lineas.update(arr => arr.map((l, i) => (i === idx ? { ...l, [campo]: valor } : l)));
  }

  async verificarDuplicados(): Promise<void> {
    this.errorGlobal.set(null);
    this.buscandoCand.set(true);
    try {
      const primeraRef = this.lineas().find(l => l.referencia_bancaria)?.referencia_bancaria ?? null;
      const res = await this.svc.buscarCandidatosErp({
        talonario_id: this.talonarioId(),
        numero_fisico: this.numeroFisico(),
        fecha_recibo: this.fechaRecibo(),
        tipo_pagador: this.tipoPagador(),
        persona_id: this.personaId(),
        puesto_id: this.puestoId(),
        monto_total: this.resumenLineas().total || null,
        referencia_bancaria: primeraRef,
      });
      this.candidatos.set(res);
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error buscando candidatos.');
    } finally {
      this.buscandoCand.set(false);
    }
  }

  async guardarRecibo(continuarSiguiente: boolean): Promise<void> {
    if (this.guardando()) return;
    this.errorGlobal.set(null);
    this.mensajeOk.set(null);
    const tid = this.talonarioId();
    if (!tid) {
      this.errorGlobal.set('Seleccione un talonario.');
      return;
    }
    this.guardando.set(true);
    try {
      const res = await this.svc.registrarRecibo({
        talonario_id: tid,
        numero_fisico: this.numeroFisico(),
        fecha_recibo: this.fechaRecibo(),
        tipo_pagador: this.tipoPagador(),
        socio_id: this.tipoPagador() === 'socio' ? this.personaId() : null,
        inquilino_id: this.tipoPagador() === 'inquilino' ? this.personaId() : null,
        tercero_nombre: this.tipoPagador() === 'tercero' ? this.terceroNombre() : null,
        tercero_documento: null,
        puesto_id: this.puestoId(),
        lineas: this.lineas(),
        fuente_documento: this.fuenteDocumento(),
        archivo_caja_fecha: this.fechaRecibo(),
        observacion: this.observacion() || null,
        estado_inicial: this.estadoInicial(),
        excepcion_fecha: this.excepcionFecha(),
        excepcion_motivo: this.excepcionMotivo() || null,
        motivo_anulacion: this.estadoInicial() === 'ANULADO' ? this.observacion() : null,
        idempotency_key: this.idempotencyKey(),
      });
      this.mensajeOk.set(
        `Recibo ${res.serie_fisica}-${res.numero_fisico} guardado (ID #${res.recibo_id}, ${res.estado}, Atribución: ${res.atribucion_estado}${res.idempotente ? ', reintento idempotente' : ''}).`,
      );
      if (continuarSiguiente) {
        this.idempotencyKey.set(this.nuevaUuid());
        this.numeroFisico.set(sugerirSiguienteNumeroFisico(res.numero_fisico));
        this.lineas.set([this.lineaVacia()]);
        this.observacion.set('');
        this.candidatos.set(null);
      }
    } catch (e) {
      // Se conserva idempotencyKey ante error de red/respuesta incierta para evitar duplicados al reintentar
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error al guardar recibo histórico.');
    } finally {
      this.guardando.set(false);
    }
  }

  async buscarRecibos(): Promise<void> {
    this.errorGlobal.set(null);
    try {
      const rows = await this.svc.listarRecibos({
        fecha_desde: this.filtroDesde(),
        fecha_hasta: this.filtroHasta(),
        estado: this.filtroEstado(),
        metodo_pago: this.filtroMetodo(),
        texto: this.filtroTexto(),
      });
      this.listaRecibos.set(rows);
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error listando recibos.');
    }
  }

  async abrirDetalle(id: number): Promise<void> {
    this.errorGlobal.set(null);
    try {
      const d = await this.svc.obtenerDetalle(id);
      this.detalleActual.set(d);
      this.revMotivo.set('');
      this.revEvidencia.set(d.cabecera.evidencia_conciliacion ?? '');
      this.revPagoErpId.set(d.cabecera.pago_erp_vinculado_id);
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error abriendo detalle.');
    }
  }

  async aplicarRevision(): Promise<void> {
    const det = this.detalleActual();
    if (!det) return;
    this.errorGlobal.set(null);
    try {
      await this.svc.revisarEstado({
        recibo_id: det.cabecera.id,
        nuevo_estado: this.revEstado(),
        motivo: this.revMotivo(),
        pago_erp_vinculado_id: this.revPagoErpId(),
        saldo_inicial_cubierto: false,
        evidencia_conciliacion: this.revEvidencia() || null,
        expected_updated_at: det.cabecera.updated_at,
      });
      await this.abrirDetalle(det.cabecera.id);
      await this.buscarRecibos();
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error aplicando revisión.');
    }
  }

  async cargarPanelAvance(): Promise<void> {
    this.errorGlobal.set(null);
    try {
      const p = await this.svc.obtenerPanelAvance({
        modo_fecha: this.panelModoFecha(),
        talonario_id: this.panelTalonarioId(),
        anio_meta: 2026,
        mes_meta: this.panelMesMeta(),
      });
      this.panel.set(p);
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error cargando panel de avance.');
    }
  }

  async crearTalonario(): Promise<void> {
    this.errorGlobal.set(null);
    try {
      await this.svc.guardarTalonario({
        codigo_talonario: this.nuevoTalCodigo(),
        serie: this.nuevoTalSerie(),
        ambito_numeracion: '2026',
        tipo_pagador_objetivo: 'mixto',
        fecha_inicio_habilitada: this.nuevoTalInicio() || '2026-01-01',
        fecha_corte_real: this.nuevoTalCorte() || null,
        rango_desde: null,
        rango_hasta: null,
        observacion: null,
      });
      this.talonarios.set(await this.svc.listarTalonarios());
      this.mensajeOk.set('Talonario guardado.');
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error guardando talonario.');
    }
  }

  async guardarMeta(): Promise<void> {
    this.errorGlobal.set(null);
    try {
      await this.svc.guardarMetaAvance({
        anio: 2026,
        mes: this.panelMesMeta(),
        talonario_id: this.panelTalonarioId(),
        cantidad_esperada: this.metaCantidad(),
        monto_cierre_referencia: this.metaCierre(),
        fuente_confirmacion: this.metaFuente(),
        observacion: null,
      });
      await this.cargarPanelAvance();
      this.mensajeOk.set('Meta de avance confirmada.');
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error guardando meta.');
    }
  }

  async cargarReporte(): Promise<void> {
    this.errorGlobal.set(null);
    try {
      this.reporte.set(await this.svc.obtenerReporteIngresos(this.repDesde(), this.repHasta(), this.panelTalonarioId()));
    } catch (e) {
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error generando reporte histórico.');
    }
  }

  exportarExcel(): void {
    const rep = this.reporte();
    if (!rep) return;
    const wb = XLSX.utils.book_new();
    const wsFecha = XLSX.utils.json_to_sheet(rep.por_fecha);
    const wsConcepto = XLSX.utils.json_to_sheet(rep.por_concepto);
    XLSX.utils.book_append_sheet(wb, wsFecha, 'Consolidado_Por_Fecha');
    XLSX.utils.book_append_sheet(wb, wsConcepto, 'Detalle_Por_Concepto');
    XLSX.writeFile(wb, `Reporte_Historico_${rep.desde}_${rep.hasta}.xlsx`);
  }

  imprimirCopiaHistorica(): void {
    window.print();
  }

  asValue(ev: Event): string {
    return (ev.target as HTMLInputElement | HTMLSelectElement).value;
  }

  asNumberOrNull(ev: Event): number | null {
    const v = this.asValue(ev).trim();
    if (!v) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }

  asNumberOrZero(ev: Event): number {
    return this.asNumberOrNull(ev) ?? 0;
  }

  private lineaVacia(): LineaReciboHistorico {
    return {
      concepto_id: null,
      concepto_descripcion: '',
      periodo_anio: 2026,
      periodo_mes: 1,
      monto: 0,
      metodo_pago: 'Efectivo',
      referencia_bancaria: null,
      observacion: null,
    };
  }

  private nuevaUuid(): string {
    return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  }
}

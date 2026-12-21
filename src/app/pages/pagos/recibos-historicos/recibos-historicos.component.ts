import { ChangeDetectionStrategy, Component, computed, inject, OnDestroy, OnInit, signal } from '@angular/core';
import { CommonModule, DecimalPipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import type { Subscription } from 'rxjs';
import * as XLSX from 'xlsx';
import { AuthService } from '../../../core/services/auth.service';
import {
  calcularResumenLineas,
  CandidatoErpItem,
  CandidatosErpResponse,
  ConceptoCatalogoItem,
  EstadoReciboHistorico,
  LineaReciboHistorico,
  PanelAvanceResponse,
  PersonaCatalogoItem,
  PuestoCatalogoItem,
  ReciboHistoricoResumen,
  RegularizacionTarjetas,
  ReporteIngresosHistoricosResponse,
  sugerirSiguienteNumeroFisico,
  TalonarioHistorico,
  TipoPagadorHistorico,
} from './recibos-historicos.model';
import { CamposRegularizacionTarjetasComponent } from './campos-regularizacion-tarjetas.component';
import {
  AVISO_RECIBO_FISICO_NO_ACREDITA_AUSENCIA,
  buscarSiguientePendienteId,
  crearVerificacionesVacias,
  esErrorDeRedOCierreIncertidumbre,
  esOpcionRevisionHabilitadaEnUI,
  EstadoEnvioRevision,
  evaluarPersistenciaRevision,
  ExpectativaRevision,
  generarEvidenciaYMotivoRevision,
  guardarMarcaInciertaLocal,
  leerMarcaInciertaLocal,
  limpiarMarcaInciertaLocal,
  MarcaInciertaLocal,
  obtenerBadgeClaseEstado,
  obtenerConfigOpcionRevision,
  obtenerEtiquetaEstado,
  obtenerOpcionInicialDesdeCabecera,
  obtenerOpcionesRevision,
  obtenerVerificacionesRequeridas,
  OrigenConfirmacionRevision,
  requiereSustentoDetallado,
  ResultadoRevisionOpcion,
  SnapshotRevisionPrevia,
  validarRevisionFrontend,
  VerificacionesRevision,
} from './recibos-historicos-revision.helper';
import {
  calcularRangoFechasMes,
  construirResumenTalonario,
  derivarAmbitoInterno,
  derivarSerieInterna,
  detectarAdvertenciasSolapamientoTalonario,
  etiquetaTipoTalonario,
  formatearNombreTalonarioAmigable,
  formatearNumeroFolio,
  formatearRangoFolios,
  inferirMesDeTalonario,
  MESES_AUDITORIA,
  normalizarFolioInput,
  TIPOS_TALONARIO_SIMPLIFICADO,
  validarFormularioTalonario,
} from './recibos-historicos-talonarios.helper';
import { RecibosHistoricosService } from './recibos-historicos.service';

@Component({
  selector: 'app-recibos-historicos',
  standalone: true,
  imports: [CommonModule, DecimalPipe, CamposRegularizacionTarjetasComponent],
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
                Clave idempotencia: {{ idempotencyKey().slice(0, 8) }}...
              </span>
            </div>

            @if (talonarios().length === 0) {
              <div class="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                Aún no hay talonarios físicos configurados. Solicite al Administrador registrar al menos un talonario en la pestaña <strong>Panel de Avance</strong>.
              </div>
            }

            @if (solicitudIncierta()) {
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100">
                <span>La última solicitud quedó con respuesta incierta. Los campos están bloqueados para evitar duplicados.</span>
                <div class="flex gap-2">
                  <button type="button" (click)="verificarSiYaGuardado()" class="rounded border border-amber-700 px-2.5 py-1 font-semibold">
                    Verificar si ya se guardó
                  </button>
                  <button type="button" (click)="guardarRecibo(true)" class="rounded bg-amber-700 px-2.5 py-1 font-semibold text-white">
                    Reintentar con misma clave
                  </button>
                </div>
              </div>
            }

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Talonario / Serie *</label>
                <select [disabled]="bloqueadoEnvio()"
                        class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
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
                <input type="text" placeholder="Ej. 000145 o A-000145" [disabled]="bloqueadoEnvio()"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="numeroFisico()"
                       (input)="numeroFisico.set(asValue($event))"/>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Fecha real del recibo *</label>
                <input type="date" [disabled]="bloqueadoEnvio()"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="fechaRecibo()"
                       (input)="fechaRecibo.set(asValue($event))"/>
              </div>
            </div>

            @if (regularizacionHabilitada() && (auth.esAdmin() || auth.esCaja())) {
              <label class="grid gap-1 text-xs">
                Naturaleza documental
                <select [disabled]="bloqueadoEnvio()" [value]="capturaRegularizacion() ? 'tarjetas' : 'individual'"
                        (change)="cambiarNaturaleza(asValue($event) === 'tarjetas')"
                        class="h-9 rounded-lg border px-2 dark:border-gray-600 dark:bg-gray-700">
                  <option value="individual">Recibo individual</option>
                  <option value="tarjetas">Regularización consolidada de tarjetas</option>
                </select>
              </label>
            }
            @if (capturaRegularizacion()) {
              <p class="text-xs text-amber-700 dark:text-amber-300">Documento de «Varios». Ocupa su folio físico y se registra sin efecto en ingresos.</p>
              <app-campos-regularizacion-tarjetas [(documento)]="datosRegularizacion" [deshabilitado]="bloqueadoEnvio()"/>
            } @else {
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Tipo de pagador *</label>
                <select [disabled]="bloqueadoEnvio()"
                        class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="tipoPagador()"
                        (change)="cambiarTipoPagador(asValue($event))">
                  <option value="socio">Socio</option>
                  <option value="inquilino">Inquilino</option>
                  <option value="tercero">Tercero</option>
                </select>
              </div>

              @if (tipoPagador() !== 'tercero') {
                <div>
                  <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Buscar {{ tipoPagador() }} (nombre o DNI) *</label>
                  <input type="text" placeholder="Filtrar por nombre o DNI..." [disabled]="bloqueadoEnvio()"
                         class="mb-1 h-8 w-full rounded border border-gray-300 bg-white px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="busquedaPersona()"
                         (input)="busquedaPersona.set(asValue($event))"/>
                  <select [disabled]="bloqueadoEnvio()"
                          class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="personaId() ?? ''"
                          (change)="personaId.set(asNumberOrNull($event))">
                    <option value="">-- Seleccionar ({{ personasFiltradas().length }}) --</option>
                    @for (p of personasFiltradas(); track p.id) {
                      <option [value]="p.id">{{ p.nombre }}{{ p.dni ? ' · ' + p.dni : '' }}</option>
                    }
                  </select>
                </div>
              } @else {
                <div>
                  <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Nombre tercero *</label>
                  <input type="text" placeholder="Razón social o nombre" [disabled]="bloqueadoEnvio()"
                         class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="terceroNombre()"
                         (input)="terceroNombre.set(asValue($event))"/>
                </div>
              }

              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Puesto (contexto)</label>
                <select [disabled]="bloqueadoEnvio()"
                        class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="puestoId() ?? ''"
                        (change)="puestoId.set(asNumberOrNull($event))">
                  <option value="">-- Sin puesto --</option>
                  @for (pu of puestos(); track pu.id) {
                    <option [value]="pu.id">Puesto {{ pu.codigo_puesto }}</option>
                  }
                </select>
              </div>
            </div>

            <label class="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
              <input type="checkbox" [checked]="mantenerPagador()" (change)="mantenerPagador.set($any($event.target).checked)"/>
              Mantener mismo pagador/puesto para el siguiente recibo (por defecto se limpia al guardar)
            </label>

            <!-- Líneas de detalle -->
            <div class="space-y-2 rounded-xl border border-gray-200 p-3 dark:border-gray-700">
              <div class="flex items-center justify-between">
                <h3 class="text-xs font-bold text-gray-700 dark:text-gray-200">Líneas de concepto y método por línea</h3>
                <button type="button" (click)="agregarLinea()" [disabled]="bloqueadoEnvio()"
                        class="rounded-lg border border-brand-500 px-2.5 py-1 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-300">
                  + Agregar línea
                </button>
              </div>

              @for (l of lineas(); track $index) {
                <div class="grid grid-cols-1 gap-2 rounded-lg bg-gray-50 p-2.5 dark:bg-gray-800 sm:grid-cols-12">
                  <div class="sm:col-span-3">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Concepto *</label>
                    <select [disabled]="bloqueadoEnvio()"
                            class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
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
                      <input type="number" min="2016" max="2030" placeholder="Año" [disabled]="bloqueadoEnvio()"
                             class="h-8 w-1/2 rounded border border-gray-300 bg-white px-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="l.periodo_anio ?? ''"
                             (input)="actualizarCampoLinea($index, 'periodo_anio', asNumberOrNull($event))"/>
                      <input type="number" min="1" max="12" placeholder="Mes" [disabled]="bloqueadoEnvio()"
                             class="h-8 w-1/2 rounded border border-gray-300 bg-white px-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="l.periodo_mes ?? ''"
                             (input)="actualizarCampoLinea($index, 'periodo_mes', asNumberOrNull($event))"/>
                    </div>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Importe (S/) *</label>
                    <input type="number" step="0.01" min="0.01" [disabled]="bloqueadoEnvio()"
                           class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-right font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                           [value]="l.monto"
                           (input)="actualizarCampoLinea($index, 'monto', asNumberOrZero($event))"/>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Método *</label>
                    <select [disabled]="bloqueadoEnvio()"
                            class="h-8 w-full rounded border border-gray-300 bg-white px-1.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                            [value]="l.metodo_pago"
                            (change)="actualizarCampoLinea($index, 'metodo_pago', $any(asValue($event)))">
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia</option>
                    </select>
                  </div>
                  <div class="sm:col-span-2">
                    <label class="mb-0.5 block text-[10px] text-gray-500">Ref. bancaria</label>
                    <input type="text" placeholder="N.° op." [disabled]="bloqueadoEnvio() || l.metodo_pago !== 'Transferencia'"
                           class="h-8 w-full rounded border border-gray-300 bg-white px-2 text-xs disabled:opacity-40 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                           [value]="l.referencia_bancaria ?? ''"
                           (input)="actualizarCampoLinea($index, 'referencia_bancaria', asValue($event))"/>
                  </div>
                  <div class="flex items-end justify-end sm:col-span-1">
                    @if (lineas().length > 1) {
                      <button type="button" (click)="quitarLinea($index)" [disabled]="bloqueadoEnvio()"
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

            }
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Fuente del documento *</label>
                <input type="text" [disabled]="bloqueadoEnvio()"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="fuenteDocumento()"
                       (input)="fuenteDocumento.set(asValue($event))"/>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Estado inicial</label>
                <select [disabled]="bloqueadoEnvio()"
                        class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="estadoInicial()"
                        (change)="estadoInicial.set($any(asValue($event)))">
                  <option value="REGISTRADO_PENDIENTE">Registrado (pendiente revisión)</option>
                  @if (!capturaRegularizacion()) { <option value="BORRADOR">Borrador</option> }
                  <option value="OBSERVADO">Observado (evidencia incompleta)</option>
                  <option value="ANULADO">Anulado físicamente</option>
                </select>
              </div>
              <div>
                <label class="mb-1 block text-xs font-medium text-gray-600 dark:text-gray-300">Observación / Motivo anulación</label>
                <input type="text" [disabled]="bloqueadoEnvio()"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-3 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="observacion()"
                       (input)="observacion.set(asValue($event))"/>
              </div>
            </div>

            @if (auth.esAdmin()) {
              <div class="flex flex-wrap items-center gap-3 rounded-lg border border-gray-200 p-2.5 text-xs dark:border-gray-700">
                <label class="flex items-center gap-1.5 font-medium text-gray-700 dark:text-gray-200">
                  <input type="checkbox" [disabled]="bloqueadoEnvio()" [checked]="excepcionFecha()" (change)="excepcionFecha.set($any($event.target).checked)"/>
                  Excepción de fecha autorizada por Administrador
                </label>
                @if (excepcionFecha()) {
                  <input type="text" placeholder="Motivo de excepción de fecha (mín. 5 car.)" [disabled]="bloqueadoEnvio()"
                         class="h-8 flex-1 rounded border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="excepcionMotivo()"
                         (input)="excepcionMotivo.set(asValue($event))"/>
                }
              </div>
            }

            <div class="flex flex-wrap justify-end gap-2 pt-2">
              @if (!capturaRegularizacion()) {
              <button type="button" (click)="verificarDuplicados()" [disabled]="buscandoCand()"
                      class="rounded-lg border border-gray-300 px-3 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-200">
                {{ buscandoCand() ? 'Buscando...' : 'Verificar duplicados / candidatos ERP' }}
              </button>
              }
              <button type="button" (click)="guardarRecibo(true)" [disabled]="guardando()"
                      class="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                {{ guardando() ? 'Guardando...' : 'Guardar y continuar siguiente' }}
              </button>
            </div>
          </div>

          <!-- Panel lateral de candidatos ERP y duplicados -->
          @if (!capturaRegularizacion()) {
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
                    <div class="text-[11px] text-gray-600 dark:text-gray-300">{{ c.confianza }} {{ c.anulado ? '(ANULADO)' : '' }} {{ c.ya_vinculado ? '(YA VINCULADO)' : '' }}</div>
                  </div>
                }
              </div>
            }
          </div>
          }
        </div>
      }

      <!-- TAB 2: BÚSQUEDA Y REVISIÓN -->
      @if (tabActiva() === 'revision') {
        <div class="space-y-4 rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
          <!-- UX-002.08: Organización mensual y filtros operativos -->
          <div class="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-8">
            <div>
              <label for="rev-filtro-anio" class="mb-0.5 block text-[10px] font-medium text-gray-500">Año</label>
              <input id="rev-filtro-anio" type="number" min="2020" max="2035"
                     class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                     [value]="filtroAnio()" (input)="cambiarFiltroAnio(asNumberOrNull($event))"/>
            </div>
            <div>
              <label for="rev-filtro-mes" class="mb-0.5 block text-[10px] font-medium text-gray-500">Mes</label>
              <select id="rev-filtro-mes" class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtroMes() ?? ''" (change)="cambiarFiltroMes(asNumberOrNull($event))">
                <option value="">Todos los meses</option>
                @for (m of mesesAuditoria; track m.numero) {
                  <option [value]="m.numero">{{ m.nombre }}</option>
                }
              </select>
            </div>
            <div>
              <label for="rev-filtro-tipo" class="mb-0.5 block text-[10px] font-medium text-gray-500">Pagador</label>
              <select id="rev-filtro-tipo" class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtroTipoPagador()" (change)="filtroTipoPagador.set(asValue($event))">
                <option value="">Todos</option>
                <option value="socio">Socios</option>
                <option value="inquilino">Inquilinos</option>
                <option value="tercero">Terceros</option>
              </select>
            </div>
            <div>
              <label for="rev-filtro-tal" class="mb-0.5 block text-[10px] font-medium text-gray-500">Talonario</label>
              <select id="rev-filtro-tal" class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtroTalonarioId() ?? ''" (change)="filtroTalonarioId.set(asNumberOrNull($event))">
                <option value="">Todos los talonarios</option>
                @for (tl of talonarios(); track tl.id) {
                  <option [value]="tl.id">{{ tl.codigo_talonario }}</option>
                }
              </select>
            </div>
            <div>
              <label for="rev-filtro-estado" class="mb-0.5 block text-[10px] font-medium text-gray-500">Estado</label>
              <select id="rev-filtro-estado" class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtroEstado()" (change)="filtroEstado.set(asValue($event))">
                <option value="">Todos los estados</option>
                <option value="BORRADOR">Borrador</option>
                <option value="REGISTRADO_PENDIENTE">Pendiente de revisión</option>
                <option value="OBSERVADO">Observado</option>
                <option value="CONCILIADO_EXISTENTE">Conciliado (existente / apertura)</option>
                <option value="RECONOCIDO_FALTANTE">Ingreso faltante reconocido</option>
                <option value="ANULADO">Anulado</option>
              </select>
            </div>
            <div>
              <label for="rev-filtro-metodo" class="mb-0.5 block text-[10px] font-medium text-gray-500">Método</label>
              <select id="rev-filtro-metodo" class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                      [value]="filtroMetodo()" (change)="filtroMetodo.set(asValue($event))">
                <option value="">Todos métodos</option>
                <option value="Efectivo">Efectivo</option>
                <option value="Transferencia">Transferencia</option>
              </select>
            </div>
            <div class="col-span-2">
              <label for="rev-filtro-texto" class="mb-0.5 block text-[10px] font-medium text-gray-500">Buscar</label>
              <div class="flex gap-1.5">
                <input id="rev-filtro-texto" type="text" placeholder="Folio, descripción, período o pagador…"
                       class="h-9 flex-1 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="filtroTexto()" (input)="filtroTexto.set(asValue($event))"/>
                <button type="button" (click)="buscarRecibos(true)"
                        class="h-9 shrink-0 rounded-lg bg-brand-600 px-3 text-xs font-semibold text-white hover:bg-brand-700">
                  Buscar
                </button>
              </div>
            </div>
          </div>
          <div class="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400">
            <span>Rango de fechas:</span>
            <input type="date" class="h-7 rounded border border-gray-300 bg-gray-50 px-2 text-[11px] dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroDesde()" (input)="filtroDesde.set(asValue($event)); filtroMes.set(null)"/>
            <span>al</span>
            <input type="date" class="h-7 rounded border border-gray-300 bg-gray-50 px-2 text-[11px] dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                   [value]="filtroHasta()" (input)="filtroHasta.set(asValue($event)); filtroMes.set(null)"/>
          </div>

          <!-- Indicadores de avance (vista actual, UX-HIST-004) -->
          <div class="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
            <div class="rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 dark:border-gray-700 dark:bg-gray-800/60">
              <div class="text-[10px] font-medium text-gray-500 dark:text-gray-400">Encontrados</div>
              <div class="text-sm font-bold text-gray-800 dark:text-white">{{ totalRecibos() }}</div>
            </div>
            <div class="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 dark:border-sky-800 dark:bg-sky-900/20">
              <div class="text-[10px] font-medium text-sky-700 dark:text-sky-300">Pendientes (pág.)</div>
              <div class="text-sm font-bold text-sky-800 dark:text-sky-200">{{ indicadoresPagina().pendientes }}</div>
            </div>
            <div class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 dark:border-amber-800 dark:bg-amber-900/20">
              <div class="text-[10px] font-medium text-amber-700 dark:text-amber-300">Observados (pág.)</div>
              <div class="text-sm font-bold text-amber-800 dark:text-amber-200">{{ indicadoresPagina().observados }}</div>
            </div>
            <div class="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 dark:border-blue-800 dark:bg-blue-900/20">
              <div class="text-[10px] font-medium text-blue-700 dark:text-blue-300">Conciliados (pág.)</div>
              <div class="text-sm font-bold text-blue-800 dark:text-blue-200">{{ indicadoresPagina().conciliados }}</div>
            </div>
            <div class="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 dark:border-emerald-800 dark:bg-emerald-900/20">
              <div class="text-[10px] font-medium text-emerald-700 dark:text-emerald-300">Faltantes rec. (pág.)</div>
              <div class="text-sm font-bold text-emerald-800 dark:text-emerald-200">{{ indicadoresPagina().reconocidos }}</div>
            </div>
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
                    <td class="py-2 pr-2">{{ r.regularizacion_tarjetas ? 'Regularización documental' : r.atribucion_estado }}</td>
                    <td class="py-2 pr-2 text-right font-mono">S/ {{ (r.regularizacion_tarjetas?.importe_documental ?? r.total_general) | number:'1.2-2' }}</td>
                    <td class="py-2 pr-2">
                      <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                            [class]="badgeClaseEstado(r)"
                            [title]="'Código técnico: ' + r.estado">
                        {{ etiquetaEstado(r) }}
                      </span>
                      @if (r.enlace_erp_invalido) {
                        <span class="ml-1 rounded-full bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">Enlace inválido</span>
                      }
                    </td>
                    <td class="py-2 pr-2">{{ r.operador_nombre ?? '-' }}</td>
                    <td class="py-2 text-right">
                      <button type="button" (click)="abrirDetalle(r.id)"
                              class="rounded border border-brand-500 px-2 py-1 text-[11px] font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-300">
                        Ver / Editar / Revisar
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

          <div class="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs text-gray-600 dark:text-gray-300">
            <span>Total encontrados: <strong>{{ totalRecibos() }}</strong> (página {{ paginaActual() + 1 }})</span>
            <div class="flex gap-2">
              <button type="button" (click)="paginaAnterior()" [disabled]="paginaActual() === 0"
                      class="rounded border border-gray-300 px-3 py-1 disabled:opacity-40 dark:border-gray-600">
                Anterior
              </button>
              <button type="button" (click)="paginaSiguiente()" [disabled]="(paginaActual() + 1) * pageSize >= totalRecibos()"
                      class="rounded border border-gray-300 px-3 py-1 disabled:opacity-40 dark:border-gray-600">
                Siguiente
              </button>
            </div>
          </div>
        </div>
      }

      <!-- TAB 3: PANEL DE AVANCE (UX-002.09 orientado al seguimiento) -->
      @if (tabActiva() === 'panel') {
        <div class="space-y-4">
          <div class="flex flex-wrap items-end justify-between gap-3 rounded-2xl border border-gray-200 bg-white p-4 shadow-sm dark:border-gray-700 dark:bg-gray-dark">
            <div class="flex flex-wrap items-end gap-2.5">
              <div>
                <label for="panel-anio" class="mb-1 block text-[11px] font-medium text-gray-500">Ejercicio</label>
                <input id="panel-anio" type="number" min="2020" max="2035"
                       class="h-9 w-20 rounded-lg border border-gray-300 bg-gray-50 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="panelAnio()" (input)="panelAnio.set(asNumberOrZero($event) || 2026)"/>
              </div>
              <div>
                <label for="panel-mes" class="mb-1 block text-[11px] font-medium text-gray-500">Mes</label>
                <select id="panel-mes"
                        class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="panelMesMeta() ?? ''" (change)="panelMesMeta.set(asNumberOrNull($event))">
                  <option value="">Anual (todos)</option>
                  @for (m of mesesAuditoria; track m.numero) {
                    <option [value]="m.numero">{{ m.nombre }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="panel-tipo" class="mb-1 block text-[11px] font-medium text-gray-500">Tipo de pagador</label>
                <select id="panel-tipo"
                        class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="panelTipoPagador()" (change)="panelTipoPagador.set(asValue($event))">
                  <option value="">Todos</option>
                  <option value="socio">Socios</option>
                  <option value="inquilino">Inquilinos</option>
                  <option value="tercero">Terceros</option>
                </select>
              </div>
              <div>
                <label for="panel-talonario" class="mb-1 block text-[11px] font-medium text-gray-500">Talonario / Lote</label>
                <select id="panel-talonario"
                        class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="panelTalonarioId() ?? ''" (change)="panelTalonarioId.set(asNumberOrNull($event))">
                  <option value="">Todos</option>
                  @for (tl of talonariosFiltradosPanel(); track tl.id) {
                    <option [value]="tl.id">{{ tl.codigo_talonario }}</option>
                  }
                </select>
              </div>
              <div>
                <label for="panel-modo-fecha" class="mb-1 block text-[11px] font-medium text-gray-500">Dimensión temporal</label>
                <select id="panel-modo-fecha"
                        class="h-9 rounded-lg border border-gray-300 bg-gray-50 px-2.5 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                        [value]="panelModoFecha()" (change)="panelModoFecha.set($any(asValue($event)))">
                  <option value="original">Fecha original del documento</option>
                  <option value="digitacion">Fecha de digitación (Lima)</option>
                </select>
              </div>
              <button type="button" (click)="cargarPanelAvance()"
                      class="h-9 rounded-lg bg-brand-600 px-4 text-xs font-semibold text-white hover:bg-brand-700">
                Actualizar panel
              </button>
            </div>
            @if (auth.esAdmin()) {
              <div class="flex flex-wrap items-center gap-2">
                <button type="button" (click)="abrirModalNuevoTalonario()"
                        class="h-9 rounded-lg bg-emerald-600 px-3.5 text-xs font-semibold text-white hover:bg-emerald-700">
                  + Nuevo talonario
                </button>
                <button type="button" (click)="abrirModalMeta()"
                        class="h-9 rounded-lg border border-brand-600 px-3.5 text-xs font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300 dark:hover:bg-brand-900/30">
                  Configurar meta
                </button>
              </div>
            }
          </div>

          @if (panel(); as p) {
            @if (p.excede_esperado) {
              <div class="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-800 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-200">
                Alerta: la cantidad de documentos capturados ({{ p.total_documentos }}) supera la meta confirmada ({{ p.cantidad_esperada }}). Revise el inventario físico.
              </div>
            }

            <div class="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
              <div class="rounded-xl border border-gray-200 bg-white p-3.5 dark:border-gray-700 dark:bg-gray-dark">
                <div class="text-[11px] font-medium text-gray-500">Digitalizados</div>
                <div class="mt-1 text-2xl font-bold text-gray-800 dark:text-white">{{ p.total_documentos }}</div>
                @if (p.regularizaciones_tarjetas !== undefined) {
                  <p class="mt-0.5 text-[10px] text-gray-500 dark:text-gray-400">
                    Ind.: {{ p.recibos_individuales }} · Reg.: {{ p.regularizaciones_tarjetas }}
                  </p>
                }
              </div>
              <div class="rounded-xl border border-blue-200 bg-blue-50/60 p-3.5 dark:border-blue-800 dark:bg-blue-900/20">
                <div class="text-[11px] font-medium text-blue-700 dark:text-blue-300">Conciliados</div>
                <div class="mt-1 text-2xl font-bold text-blue-800 dark:text-blue-200">{{ p.conciliados }}</div>
              </div>
              <div class="rounded-xl border border-emerald-200 bg-emerald-50/60 p-3.5 dark:border-emerald-800 dark:bg-emerald-900/20">
                <div class="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">Faltantes rec.</div>
                <div class="mt-1 text-2xl font-bold text-emerald-800 dark:text-emerald-200">{{ p.reconocidos_faltantes }}</div>
              </div>
              <div class="rounded-xl border border-sky-200 bg-sky-50/60 p-3.5 dark:border-sky-800 dark:bg-sky-900/20">
                <div class="text-[11px] font-medium text-sky-700 dark:text-sky-300">Pendientes</div>
                <div class="mt-1 text-2xl font-bold text-sky-800 dark:text-sky-200">{{ p.pendientes_revision }}</div>
              </div>
              <div class="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5 dark:border-amber-800 dark:bg-amber-900/20">
                <div class="text-[11px] font-medium text-amber-700 dark:text-amber-300">Observados</div>
                <div class="mt-1 text-2xl font-bold text-amber-800 dark:text-amber-200">{{ p.observados }}</div>
              </div>
              <div class="rounded-xl border border-red-200 bg-red-50/60 p-3.5 dark:border-red-800 dark:bg-red-900/20">
                <div class="text-[11px] font-medium text-red-700 dark:text-red-300">Anulados</div>
                <div class="mt-1 text-2xl font-bold text-red-800 dark:text-red-200">{{ p.anulados }}</div>
              </div>
              <div class="rounded-xl border border-brand-200 bg-brand-50/60 p-3.5 dark:border-brand-800 dark:bg-brand-900/20">
                <div class="text-[11px] font-medium text-brand-700 dark:text-brand-300">Avance vs meta</div>
                <div class="mt-1 text-lg font-bold text-brand-700 dark:text-brand-200">
                  @if (p.cantidad_esperada !== null) {
                    {{ p.porcentaje_captura | number:'1.1-1' }}%
                  } @else if (panelTipoPagador()) {
                    <span class="text-xs font-semibold leading-tight">Sin meta específica para este filtro.</span>
                  } @else {
                    Por determinar
                  }
                </div>
                <p class="mt-0.5 text-[10px] text-gray-600 dark:text-gray-300">
                  @if (p.cantidad_esperada !== null) {
                    {{ p.total_documentos }} / {{ p.cantidad_esperada }} ({{ p.cobertura_meta }})
                  } @else if (panelTipoPagador()) {
                    Retire el filtro de tipo de pagador para consultar el avance global.
                  } @else {
                    Meta administrativa no confirmada
                  }
                </p>
              </div>
            </div>

            <div class="rounded-xl border border-gray-200 bg-white p-4 text-xs dark:border-gray-700 dark:bg-gray-dark">
              @if (p.faltantes_estado === 'CALCULADO' && p.faltantes_numeracion.length > 0) {
                <strong>Folios aún no registrados en rango numérico ({{ p.faltantes_numeracion.length }}):</strong>
                <span class="ml-2 font-mono text-gray-600 dark:text-gray-300">{{ p.faltantes_numeracion.slice(0, 50).join(', ') }}</span>
                <p class="mt-1 text-[11px] text-gray-500">
                  Nota: un folio no registrado no acredita automáticamente que el recibo físico haya sido emitido ni faltante.
                </p>
              } @else if (p.faltantes_estado === 'NO_DETERMINADO_ALFANUMERICO') {
                <span class="text-amber-700 dark:text-amber-300">Folios sin registrar: no determinados automáticamente por existir numeración alfanumérica.</span>
              } @else if (p.faltantes_estado === 'SIN_RANGO') {
                <span class="text-gray-500">Folios sin registrar: rango inicial/final no configurado en el talonario seleccionado.</span>
              } @else {
                <span class="text-gray-500">Seleccione un talonario específico para inspeccionar los folios aún no registrados de su rango numérico.</span>
              }
            </div>
          }

          <div class="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-dark">
            <div class="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 px-4 py-3 dark:border-gray-700">
              <div>
                <h4 class="text-xs font-bold text-gray-800 dark:text-white">
                  Talonarios / Lotes Registrados ({{ talonariosFiltradosPanel().length }})
                </h4>
                <p class="text-[11px] text-gray-500 dark:text-gray-400">
                  La capacidad teórica del rango no equivale a la meta confirmada ni a recibos emitidos.
                </p>
              </div>
            </div>
            <div class="overflow-x-auto">
              <table class="min-w-full divide-y divide-gray-200 text-xs dark:divide-gray-700">
                <thead class="bg-gray-50 dark:bg-gray-800/60">
                  <tr>
                    <th class="px-3 py-2 text-left">Talonario / Lote</th>
                    <th class="px-3 py-2 text-left">Tipo</th>
                    <th class="px-3 py-2 text-left">Rango de folios</th>
                    <th class="px-3 py-2 text-right">Capacidad</th>
                    <th class="px-3 py-2 text-right">Digitalizados</th>
                    <th class="px-3 py-2 text-right">Pend. revisión</th>
                    <th class="px-3 py-2 text-right">Anulados</th>
                    <th class="px-3 py-2 text-center">Estado</th>
                    @if (auth.esAdmin()) {
                      <th class="px-3 py-2 text-center">Acción</th>
                    }
                  </tr>
                </thead>
                <tbody class="divide-y divide-gray-100 dark:divide-gray-700">
                  @for (tl of talonariosFiltradosPanel(); track tl.id) {
                    <tr>
                      <td class="px-3 py-2">
                        <p class="font-semibold text-gray-800 dark:text-white">{{ nombreAmigableTalonario(tl) }}</p>
                        <p class="font-mono text-[10px] text-gray-500">{{ tl.codigo_talonario }} · Serie {{ tl.serie }} · Ámbito {{ tl.ambito_numeracion }}</p>
                      </td>
                      <td class="px-3 py-2">{{ etiquetaTipo(tl.tipo_pagador_objetivo) }}</td>
                      <td class="px-3 py-2 font-mono">
                        {{ rangoFormateadoTalonario(tl) ?? 'Sin rango' }}
                      </td>
                      <td class="px-3 py-2 text-right font-mono">
                        @if (tl.rango_desde !== null && tl.rango_hasta !== null) {
                          {{ tl.capacidad_esperada ?? (tl.rango_hasta - tl.rango_desde + 1) }}
                        } @else {
                          <span class="text-gray-400">—</span>
                        }
                      </td>
                      <td class="px-3 py-2 text-right font-semibold">{{ tl.total_registrados }}</td>
                      <td class="px-3 py-2 text-right text-sky-700 dark:text-sky-300">{{ tl.total_pendientes_revision ?? 0 }}</td>
                      <td class="px-3 py-2 text-right text-red-600 dark:text-red-400">{{ tl.total_anulados ?? 0 }}</td>
                      <td class="px-3 py-2 text-center">
                        <span class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                              [class]="tl.activo ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-200' : 'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'">
                          {{ tl.activo ? 'Activo' : 'Inactivo' }}
                        </span>
                      </td>
                      @if (auth.esAdmin()) {
                        <td class="px-3 py-2 text-center">
                          <button type="button" (click)="editarTalonario(tl)"
                                  class="rounded border border-brand-500 px-2.5 py-0.5 text-[11px] font-semibold text-brand-700 hover:bg-brand-50 dark:text-brand-300">
                            Editar
                          </button>
                        </td>
                      }
                    </tr>
                  } @empty {
                    <tr>
                      <td [attr.colspan]="auth.esAdmin() ? 9 : 8" class="py-5 text-center text-gray-400">
                        No hay talonarios que coincidan con los filtros actuales.
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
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
            @if (rep.regularizaciones_tarjetas?.length) {
              <section class="overflow-x-auto rounded-xl border p-3 text-xs dark:border-gray-700">
                <h3 class="mb-2 font-bold">Regularizaciones de tarjetas · importes documentales</h3>
                <table class="w-full text-left">
                  <thead><tr><th>Período</th><th>Fecha de emisión</th><th>Talonario / Folio</th><th>Estado</th><th>Método</th><th class="text-right">Importe</th></tr></thead>
                  <tbody>
                    @for (fila of rep.regularizaciones_tarjetas; track fila.talonario + ':' + fila.numero_fisico) {
                      <tr class="border-t dark:border-gray-700">
                        <td>{{ fila.periodo }}</td><td>{{ fila.fecha_recibo }}</td><td>{{ fila.talonario }} / {{ fila.numero_fisico }}</td>
                        <td>{{ fila.estado }}</td><td>{{ fila.metodo_pago ?? 'Sin determinar' }}</td>
                        <td class="text-right font-mono">S/ {{ fila.importe_documental | number:'1.2-2' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </section>
            }
            <div class="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900 dark:border-blue-800 dark:bg-blue-900/30 dark:text-blue-200">
              <strong>Alcance: {{ rep.alcance }}</strong> ({{ rep.desde }} al {{ rep.hasta }}). Reporte histórico auxiliar de conciliación; no constituye cierre contable oficial.
              @if ((rep.conciliados_con_enlace_invalido ?? 0) > 0) {
                <span class="ml-2 font-bold text-red-700">Alerta: {{ rep.conciliados_con_enlace_invalido }} conciliado(s) con pago ERP anulado/modificado.</span>
              }
            </div>

            <div class="grid grid-cols-1 gap-3 sm:grid-cols-5">
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Digital ERP (monetario)</div>
                <div class="text-lg font-bold">
                  @if (rep.digital_erp !== null) { S/ {{ rep.digital_erp.total | number:'1.2-2' }} } @else { N/A por talonario }
                </div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Histórico Faltante Reconocido</div>
                <div class="text-lg font-bold text-emerald-600">S/ {{ rep.historico_reconocido_faltante.total | number:'1.2-2' }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Conciliado existente (aporta 0)</div>
                <div class="text-lg font-bold text-gray-600">S/ {{ rep.historico_conciliado_sin_duplicar.total | number:'1.2-2' }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Provisional Pendiente (excluido)</div>
                <div class="text-lg font-bold text-amber-600">S/ {{ rep.historico_provisional_pendiente.total | number:'1.2-2' }}</div>
              </div>
              <div class="rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <div class="text-xs text-gray-500">Consolidado Verificado / Cierre Ref.</div>
                <div class="text-lg font-bold text-brand-600">
                  @if (rep.consolidado_verificado !== null) { S/ {{ rep.consolidado_verificado | number:'1.2-2' }} } @else { - }
                </div>
                @if (rep.monto_cierre_referencia !== null) {
                  <div class="text-[11px] text-gray-500">Cierre ref: S/ {{ rep.monto_cierre_referencia | number:'1.2-2' }} (Dif: S/ {{ rep.diferencia_vs_cierre | number:'1.2-2' }})</div>
                }
              </div>
            </div>

            <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <div class="overflow-x-auto rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <h4 class="mb-2 text-xs font-bold">Desglose por fecha original</h4>
                <table class="w-full text-left text-xs">
                  <thead><tr class="border-b text-gray-500"><th>Fecha</th><th class="text-right">Digital</th><th class="text-right">Hist. Rec.</th><th class="text-right">Provisional</th><th class="text-right">Consolidado</th></tr></thead>
                  <tbody>
                    @for (f of rep.por_fecha; track f.fecha) {
                      <tr class="border-b border-gray-100 dark:border-gray-800">
                        <td>{{ f.fecha }}</td>
                        <td class="text-right font-mono">{{ f.digital_erp !== null ? (f.digital_erp | number:'1.2-2') : '-' }}</td>
                        <td class="text-right font-mono">{{ f.historico_reconocido_faltante | number:'1.2-2' }}</td>
                        <td class="text-right font-mono">{{ f.historico_provisional_pendiente | number:'1.2-2' }}</td>
                        <td class="text-right font-mono font-bold">{{ f.consolidado_verificado !== null ? (f.consolidado_verificado | number:'1.2-2') : '-' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
              <div class="overflow-x-auto rounded-xl border border-gray-200 p-3 dark:border-gray-700">
                <h4 class="mb-2 text-xs font-bold">Desglose por concepto (solo recibos históricos)</h4>
                <table class="w-full text-left text-xs">
                  <thead><tr class="border-b text-gray-500"><th>Concepto</th><th>Método</th><th class="text-right">Reconocido</th><th class="text-right">Provisional</th></tr></thead>
                  <tbody>
                    @for (c of rep.por_concepto; track $index) {
                      <tr class="border-b border-gray-100 dark:border-gray-800">
                        <td>{{ c.concepto }}</td><td>{{ c.metodo_pago }}</td>
                        <td class="text-right font-mono">{{ c.monto_reconocido | number:'1.2-2' }}</td>
                        <td class="text-right font-mono">{{ c.monto_provisional | number:'1.2-2' }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          }
        </div>
      }

      <!-- MODAL DETALLE, EDICIÓN Y REVISIÓN (UX-002.03: z-[100000] sobre app-header z-99999 + 3 regiones fijas) -->
      @if (detalleActual(); as det) {
        <div class="fixed inset-0 z-[100000] flex items-center justify-center overflow-hidden bg-black/55 p-3 overscroll-contain sm:p-6"
             (keydown)="onModalKeydown($event)">
          <div id="modal-rh-contenedor" tabindex="-1"
               class="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl outline-none dark:bg-gray-dark sm:max-h-[calc(100dvh-3rem)]"
               role="dialog" aria-modal="true" aria-labelledby="modal-rh-titulo">
            <!-- Región 1: Encabezado fijo dentro del modal -->
            <div id="modal-rh-header" class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200 bg-white px-5 py-3.5 dark:border-gray-700 dark:bg-gray-dark">
              <div class="min-w-0">
                <p class="text-[10px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                  COPIA DE REGISTRO HISTÓRICO — NO ES RECIBO DIGITAL
                </p>
                <div class="flex flex-wrap items-center gap-2">
                  <h3 id="modal-rh-titulo" class="text-base font-bold text-gray-800 dark:text-white">
                    {{ det.cabecera.serie_fisica }}-{{ det.cabecera.numero_fisico }} · {{ det.cabecera.pagador_nombre }}
                  </h3>
                  <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                        [class]="badgeClaseEstado(det.cabecera)"
                        [title]="'Código técnico: ' + det.cabecera.estado">
                    {{ etiquetaEstado(det.cabecera) }}
                  </span>
                </div>
                <p class="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400">
                  Fecha: <strong>{{ det.cabecera.fecha_recibo }}</strong> ·
                  {{ det.cabecera.regularizacion_tarjetas ? 'Importe documental' : 'Total' }}:
                  <strong class="font-mono">S/ {{ (det.cabecera.regularizacion_tarjetas?.importe_documental ?? det.cabecera.total_general) | number:'1.2-2' }}</strong>
                  @if (pendientesRestantesEnPagina() > 0 && auth.esAdmin()) {
                    <span class="ml-2 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold text-sky-800 dark:bg-sky-900/40 dark:text-sky-200">
                      {{ pendientesRestantesEnPagina() }} pendiente(s) en pág.
                    </span>
                  }
                </p>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                @if (puedeEditarDetalle(det.cabecera)) {
                  <button type="button" (click)="iniciarEdicionDetalle()"
                          [disabled]="revEnvioBloqueado()"
                          class="rounded-lg border border-brand-500 px-3 py-1.5 text-xs font-semibold text-brand-600 disabled:opacity-50 dark:text-brand-300">
                    {{ modoEdicionDetalle() ? 'Cancelar edición' : 'Editar registro' }}
                  </button>
                }
                <button type="button" (click)="imprimirCopiaHistorica()"
                        class="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold dark:border-gray-600 dark:text-gray-200">
                  Imprimir Copia
                </button>
                <button type="button" (click)="cerrarModalDetalle()"
                        [disabled]="revEstadoEnvio() === 'procesando' || guardando()"
                        aria-label="Cerrar ventana"
                        class="rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:text-gray-200 dark:hover:bg-gray-800">
                  ✕
                </button>
              </div>
            </div>

            <!-- Región 2: Contenido central desplazable -->
            <div id="modal-rh-body" class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
              @if (det.cabecera.saldo_inicial_cubierto) {
                <div class="rounded-xl border border-indigo-300 bg-indigo-50 px-4 py-2.5 text-xs text-indigo-900 dark:border-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-200">
                  <strong>Estado histórico preservado:</strong> este documento fue clasificado previamente como
                  <em>Cubierto por saldo inicial o apertura</em>. Se muestra su estado actual sin reclasificarlo automáticamente.
                </div>
              }

            <!-- Banners de error, estado y confirmación DENTRO del modal (UX-HIST-002 / UX-HIST-003) -->
            @if (modalError()) {
              <div id="modal-rh-error-banner" role="alert" aria-live="assertive"
                   class="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-800 dark:border-red-700 dark:bg-red-900/40 dark:text-red-200">
                <div class="font-bold">
                  {{ revEstadoEnvio() === 'rechazado' ? 'Revisión rechazada — el registro no fue modificado' : 'No se pudo completar la operación' }}
                </div>
                <div class="mt-0.5">{{ modalError() }}</div>
              </div>
            }
            @if (modalMensajeOk()) {
              <div role="status" aria-live="polite"
                   class="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800 dark:border-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-200">
                {{ modalMensajeOk() }}
              </div>
            }
            @if (revEstadoEnvio() === 'procesando') {
              <div role="status" aria-live="polite"
                   class="rounded-xl border border-blue-300 bg-blue-50 px-4 py-2.5 text-xs font-semibold text-blue-800 dark:border-blue-700 dark:bg-blue-900/30 dark:text-blue-200">
                Procesando revisión en el servidor… No cierre la ventana ni vuelva a enviar.
              </div>
            }
            @if (revEstadoEnvio() === 'incierto') {
              <div role="alert" aria-live="assertive"
                   class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-900/40 dark:text-amber-100">
                <div>
                  <div class="font-bold">Resultado incierto — el reenvío está bloqueado</div>
                  <div>{{ revMensajeEstado() }}</div>
                </div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" (click)="verificarEstadoPersistidoRevision()"
                          [disabled]="verificandoPersistencia()"
                          class="rounded-lg bg-amber-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50">
                    {{ verificandoPersistencia() ? 'Verificando…' : 'Verificar resultado nuevamente' }}
                  </button>
                  <button id="btn-rh-salir-incierto" type="button" (click)="salirConResultadoIncierto()"
                          [disabled]="verificandoPersistencia()"
                          class="rounded-lg border border-amber-800 bg-white px-3 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:bg-gray-800 dark:text-amber-100">
                    Salir sin reenviar
                  </button>
                </div>
              </div>
            }
            @if (revMarcaInciertaPendiente(); as marca) {
              <div role="alert" aria-live="assertive"
                   class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-orange-400 bg-orange-50 px-4 py-3 text-xs text-orange-900 dark:border-orange-700 dark:bg-orange-900/40 dark:text-orange-100">
                <div>
                  <div class="font-bold">Atención: operación previa con resultado incierto en este recibo</div>
                  <div>
                    Se salió previamente sin confirmar desde v{{ marca.versionPrevia }}. Revise el estado actual
                    (<strong>{{ etiquetaEstado(det.cabecera) }}</strong>, v{{ det.cabecera.version_actual }}) y el historial de versiones
                    antes de habilitar nuevas operaciones.
                  </div>
                </div>
                <button type="button" (click)="confirmarLecturaEstadoIncierto()"
                        class="rounded-lg bg-orange-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-800">
                  He verificado el estado actual en historial
                </button>
              </div>
            }

            <div class="grid grid-cols-2 gap-2 text-xs text-gray-700 dark:text-gray-200 sm:grid-cols-4">
              <div>Fecha recibo: <strong class="text-gray-900 dark:text-white">{{ det.cabecera.fecha_recibo }}</strong></div>
              <div>
                Estado:
                <span class="rounded-full px-2 py-0.5 text-[11px] font-semibold"
                      [class]="badgeClaseEstado(det.cabecera)"
                      [title]="'Código técnico: ' + det.cabecera.estado">
                  {{ etiquetaEstado(det.cabecera) }}
                </span>
              </div>
              <div>Atribución: <strong class="text-gray-900 dark:text-white">{{ det.cabecera.atribucion_estado }}</strong></div>
              <div>{{ det.cabecera.regularizacion_tarjetas ? 'Importe documental' : 'Total' }}:
                <strong class="font-mono text-gray-900 dark:text-white">S/ {{ (det.cabecera.regularizacion_tarjetas?.importe_documental ?? det.cabecera.total_general) | number:'1.2-2' }}</strong></div>
              <div>Digitador: <strong class="text-gray-900 dark:text-white">{{ det.cabecera.operador_nombre ?? '-' }}</strong></div>
              <div>Fuente: <strong class="text-gray-900 dark:text-white">{{ det.cabecera.fuente_documento }}</strong></div>
              <div class="col-span-2">Evidencia actual: <strong class="text-gray-900 dark:text-white">{{ det.cabecera.evidencia_conciliacion ?? '-' }}</strong></div>
            </div>

            @if (det.cabecera.enlace_erp_invalido) {
              <div class="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-700 dark:border-red-700 dark:bg-red-900/30 dark:text-red-200">
                Alerta: el pago ERP vinculado (#{{ det.cabecera.pago_erp_vinculado_id }}) fue anulado o modificado posteriormente. Requiere nueva revisión.
              </div>
            }

            @if (det.cabecera.regularizacion_tarjetas; as doc) {
              @if (modoEdicionDetalle()) {
                <div class="grid gap-2 text-xs">
                  <label>Fecha de emisión <input type="date" class="rounded border p-1 dark:bg-gray-700" [value]="edFecha()" (input)="edFecha.set(asValue($event))"/></label>
                  <label>Fuente <input class="rounded border p-1 dark:bg-gray-700" [value]="edFuente()" (input)="edFuente.set(asValue($event))"/></label>
                  <app-campos-regularizacion-tarjetas [(documento)]="edRegularizacion" [deshabilitado]="guardando()"/>
                  <label>Observación <input class="rounded border p-1 dark:bg-gray-700" [value]="edObservacion()" (input)="edObservacion.set(asValue($event))"/></label>
                  @if (auth.esAdmin()) {
                    <label><input type="checkbox" [checked]="edExcepcion()" (change)="edExcepcion.set(asChecked($event))"/> Excepción de fecha</label>
                    @if (edExcepcion()) {
                      <label>Motivo de excepción <input class="rounded border p-1 dark:bg-gray-700" [value]="edExcepcionMotivo()" (input)="edExcepcionMotivo.set(asValue($event))"/></label>
                    }
                  }
                  <label>Motivo de edición <input class="rounded border p-1 dark:bg-gray-700" [value]="edMotivo()" (input)="edMotivo.set(asValue($event))"/></label>
                  <button type="button" [disabled]="guardando()" (click)="guardarEdicionDetalle()" class="justify-self-end rounded bg-brand-600 px-3 py-1.5 text-white disabled:opacity-50">
                    {{ guardando() ? 'Guardando…' : 'Guardar cambios documentales' }}
                  </button>
                </div>
              } @else {
                <dl class="grid gap-2 rounded border p-3 text-xs sm:grid-cols-2 dark:border-gray-700">
                  <div><dt>Naturaleza</dt><dd class="font-semibold">Regularización consolidada de tarjetas</dd></div>
                  <div><dt>Período</dt><dd>{{ doc.periodo }}</dd></div>
                  <div><dt>Descripción</dt><dd>{{ doc.descripcion }}</dd></div>
                  <div><dt>Método</dt><dd>{{ doc.metodo_pago ?? 'Sin determinar' }}</dd></div>
                  <div><dt>Evidencia documental</dt><dd>{{ doc.evidencia ?? 'Sin evidencia registrada' }}</dd></div>
                  <div><dt>Observaciones</dt><dd>{{ det.cabecera.observacion ?? '—' }}</dd></div>
                </dl>
              }
            } @else if (!modoEdicionDetalle()) {
              <table class="w-full text-left text-xs text-gray-800 dark:text-gray-100">
                <thead>
                  <tr class="border-b border-gray-200 text-gray-500 dark:border-gray-700 dark:text-gray-300">
                    <th class="py-1">Concepto</th>
                    <th class="py-1">Período</th>
                    <th class="py-1">Método / Ref</th>
                    <th class="py-1 text-right">Importe</th>
                  </tr>
                </thead>
                <tbody>
                  @for (l of det.detalle; track l.id) {
                    <tr class="border-b border-gray-100 text-gray-800 dark:border-gray-800 dark:text-gray-100">
                      <td class="py-1">{{ l.concepto_descripcion }}</td>
                      <td class="py-1">{{ l.periodo_anio || '-' }}/{{ l.periodo_mes || '-' }}</td>
                      <td class="py-1">{{ l.metodo_pago }} {{ l.referencia_bancaria ? '(' + l.referencia_bancaria + ')' : '' }}</td>
                      <td class="py-1 text-right font-mono font-semibold text-gray-900 dark:text-white">S/ {{ l.monto | number:'1.2-2' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            } @else {
              <!-- Formulario real de edición (rpc_rh_editar_recibo con OCC y motivo) -->
              <div class="space-y-3 rounded-xl border border-brand-200 bg-brand-50/40 p-3 dark:border-brand-800 dark:bg-gray-800">
                <div class="text-xs font-bold text-brand-700 dark:text-brand-300">
                  Editar recibo histórico (v{{ det.cabecera.version_actual }} · OCC activo)
                </div>
                <div class="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <input type="date" class="h-8 rounded border px-2 text-xs dark:border-gray-600 dark:bg-gray-700" [value]="edFecha()" (input)="edFecha.set(asValue($event))"/>
                  <select class="h-8 rounded border px-2 text-xs dark:border-gray-600 dark:bg-gray-700" [value]="edPuestoId() ?? ''" (change)="edPuestoId.set(asNumberOrNull($event))">
                    <option value="" [selected]="edPuestoId() === null">-- Sin puesto --</option>
                    @for (pu of puestos(); track pu.id) { <option [value]="pu.id" [selected]="edPuestoId() === pu.id">Puesto {{ pu.codigo_puesto }}</option> }
                  </select>
                  <input type="text" placeholder="Fuente" class="h-8 rounded border px-2 text-xs dark:border-gray-600 dark:bg-gray-700" [value]="edFuente()" (input)="edFuente.set(asValue($event))"/>
                </div>
                @for (l of edLineas(); track $index) {
                  <div class="grid grid-cols-4 gap-2 text-xs">
                    <input type="text" class="h-8 rounded border px-2 dark:border-gray-600 dark:bg-gray-700" [value]="l.concepto_descripcion" (input)="actualizarEdLinea($index, 'concepto_descripcion', asValue($event))"/>
                    <input type="number" step="0.01" class="h-8 rounded border px-2 text-right font-mono dark:border-gray-600 dark:bg-gray-700" [value]="l.monto" (input)="actualizarEdLinea($index, 'monto', asNumberOrZero($event))"/>
                    <select class="h-8 rounded border px-2 dark:border-gray-600 dark:bg-gray-700" [value]="l.metodo_pago" (change)="actualizarEdLinea($index, 'metodo_pago', $any(asValue($event)))">
                      <option value="Efectivo">Efectivo</option>
                      <option value="Transferencia">Transferencia</option>
                    </select>
                    <input type="text" placeholder="Ref. bancaria" class="h-8 rounded border px-2 dark:border-gray-600 dark:bg-gray-700" [value]="l.referencia_bancaria ?? ''" (input)="actualizarEdLinea($index, 'referencia_bancaria', asValue($event))"/>
                  </div>
                }
                <input type="text" placeholder="Motivo obligatorio de edición (mín. 5 car.)" class="h-8 w-full rounded border px-2 text-xs dark:border-gray-600 dark:bg-gray-700"
                       [value]="edMotivo()" (input)="edMotivo.set(asValue($event))"/>
                <div class="flex justify-end">
                  <button type="button" [disabled]="guardando()" (click)="guardarEdicionDetalle()" class="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white disabled:opacity-50">
                    {{ guardando() ? 'Guardando…' : 'Guardar cambios' }}
                  </button>
                </div>
              </div>
            }

            @if (auth.esAdmin() && (!det.cabecera.regularizacion_tarjetas || regularizacionHabilitada())) {
              <div class="space-y-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 class="text-xs font-bold text-gray-800 dark:text-white">
                      {{ det.cabecera.regularizacion_tarjetas ? 'Revisión documental' : 'Revisión rápida y conciliación' }} (Administrador)
                    </h4>
                    <p class="text-[11px] text-gray-500 dark:text-gray-400">
                      Seleccione el resultado, confirme las verificaciones humanas y revise la evidencia generada. Atajo: Ctrl+Enter para confirmar.
                    </p>
                  </div>
                  @if (!det.cabecera.regularizacion_tarjetas) {
                    <button type="button" (click)="buscarCandidatosRevision(det.cabecera)"
                            [disabled]="revBuscandoCandidatos() || revEnvioBloqueado()"
                            class="rounded-lg border border-blue-500 px-3 py-1.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 disabled:opacity-50 dark:text-blue-300 dark:hover:bg-blue-900/30">
                      {{ revBuscandoCandidatos() ? 'Buscando en ERP…' : 'Buscar candidatos ERP elegibles' }}
                    </button>
                  }
                </div>

                <!-- 1. Selección visual del resultado (UX-002.01: 2 columnas equilibradas) -->
                <div id="rev-opcion" tabindex="-1" class="space-y-2">
                  <div class="text-[11px] font-semibold text-gray-700 dark:text-gray-200">1. Resultado de la revisión *</div>
                  @if (!det.cabecera.regularizacion_tarjetas) {
                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      @for (op of opcionesRevisionPrincipales(); track op.id) {
                        <button type="button"
                                (click)="seleccionarOpcionRevision(op.id)"
                                [disabled]="revEnvioBloqueado()"
                                [class]="revOpcion() === op.id
                                  ? 'rounded-xl border-2 border-brand-600 bg-brand-50 p-3 text-left transition dark:bg-brand-900/30'
                                  : 'rounded-xl border border-gray-300 bg-white p-3 text-left transition hover:border-brand-400 dark:border-gray-600 dark:bg-gray-800'">
                          <div class="text-xs font-bold text-gray-800 dark:text-white">{{ op.titulo }}</div>
                          <div class="mt-0.5 text-[11px] text-gray-600 dark:text-gray-300">{{ op.descripcion }}</div>
                        </button>
                      }
                    </div>
                  }
                  <div class="flex flex-wrap gap-1.5">
                    @for (op of opcionesRevisionSecundarias(); track op.id) {
                      <button type="button"
                              (click)="seleccionarOpcionRevision(op.id)"
                              [disabled]="revEnvioBloqueado()"
                              [class]="revOpcion() === op.id
                                ? 'rounded-lg border-2 border-brand-600 bg-brand-50 px-2.5 py-1 text-[11px] font-bold text-brand-700 dark:bg-brand-900/30 dark:text-brand-200'
                                : 'rounded-lg border border-gray-300 bg-white px-2.5 py-1 text-[11px] font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200'">
                        {{ op.titulo }}
                      </button>
                    }
                  </div>
                  @if (revErroresCampos()['rev-opcion']) {
                    <p class="text-[11px] font-semibold text-red-600 dark:text-red-400">{{ revErroresCampos()['rev-opcion'] }}</p>
                  }
                  @if (revOpcion() === 'INGRESO_FALTANTE') {
                    <div class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                      {{ avisoReciboFisicoNoAcredita }}
                    </div>
                  }
                </div>

                <!-- 2. Candidatos ERP elegibles con selección directa (UX-HIST-004) -->
                @if (!det.cabecera.regularizacion_tarjetas && (revBusquedaErpEjecutada() || revOpcion() === 'CONCILIAR_ERP' || revCandidatos().length > 0)) {
                  <div id="rev-candidatos-erp" tabindex="-1"
                       class="space-y-1.5 rounded-lg border p-2.5 text-[11px]"
                       [class]="revErroresCampos()['rev-candidatos-erp'] ? 'border-red-400 bg-red-50/40 dark:border-red-700' : 'border-gray-200 dark:border-gray-700'">
                    <div class="flex flex-wrap items-center justify-between gap-2">
                      <span class="font-semibold text-gray-700 dark:text-gray-200">
                        Candidatos ERP elegibles ({{ revCandidatos().length }})
                      </span>
                      @if (revPagoErpId()) {
                        <span class="flex items-center gap-1.5 rounded-full bg-blue-100 px-2 py-0.5 font-semibold text-blue-800 dark:bg-blue-900/40 dark:text-blue-200">
                          {{ revCandidatoSeleccionado() ? 'Candidato: #' + revPagoErpId() + ' · ' + revCandidatoSeleccionado()!.codigo_transaccion : 'ID manual: Pago #' + revPagoErpId() + ' (validado por servidor)' }}
                          <button type="button" (click)="quitarCandidatoRevision()" [disabled]="revEnvioBloqueado()"
                                  class="ml-1 underline hover:text-blue-950">Quitar</button>
                        </span>
                      }
                    </div>
                    @if (revCandidatos().length > 0) {
                      <div class="max-h-40 space-y-1 overflow-y-auto">
                        @for (c of revCandidatos(); track c.pago_id) {
                          <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5"
                               [class]="revPagoErpId() === c.pago_id
                                 ? 'border border-blue-500 bg-blue-50 dark:bg-blue-900/30'
                                 : 'bg-gray-50 dark:bg-gray-800'">
                            <div class="space-y-0.5">
                              <div class="font-mono font-semibold text-gray-800 dark:text-white">
                                #{{ c.pago_id }} · {{ c.codigo_transaccion }} · {{ c.fecha_lima }} · S/ {{ c.monto_total | number:'1.2-2' }}
                              </div>
                              <div class="text-[10px] text-gray-500 dark:text-gray-400">
                                {{ c.metodo_pago }} {{ c.comprobante ? '· Ref: ' + c.comprobante : '' }} · {{ c.confianza }}
                                @if (c.anulado) { <span class="font-bold text-red-600"> (ANULADO)</span> }
                                @if (c.ya_vinculado) { <span class="font-bold text-amber-600"> (YA VINCULADO)</span> }
                              </div>
                            </div>
                            <button type="button"
                                    [disabled]="c.anulado || c.ya_vinculado || revEnvioBloqueado()"
                                    (click)="seleccionarCandidatoRevision(c)"
                                    [class]="revPagoErpId() === c.pago_id
                                      ? 'rounded bg-emerald-600 px-2.5 py-1 font-semibold text-white'
                                      : 'rounded bg-blue-600 px-2.5 py-1 font-semibold text-white hover:bg-blue-700 disabled:opacity-40'">
                              {{ revPagoErpId() === c.pago_id ? 'Seleccionado' : 'Seleccionar' }}
                            </button>
                          </div>
                        }
                      </div>
                    } @else if (revBusquedaErpEjecutada()) {
                      <p class="text-gray-500 dark:text-gray-400">
                        No se encontraron pagos digitales ERP equivalentes en la ventana de ±7 días.
                      </p>
                    } @else {
                      <p class="text-gray-500 dark:text-gray-400">
                        Pulse <strong>Buscar candidatos ERP elegibles</strong> para seleccionar un pago directamente sin copiar IDs.
                      </p>
                    }
                    <!-- R1-C1: Opción secundaria colapsable para ID ERP manual (fuera de ventana ±7 días) -->
                    @if (revOpcion() === 'CONCILIAR_ERP') {
                      <div class="border-t border-gray-200 pt-2 dark:border-gray-700">
                        <button type="button" (click)="revMostrarIdManual.set(!revMostrarIdManual())"
                                [disabled]="revEnvioBloqueado()"
                                class="text-[11px] font-semibold text-blue-700 underline hover:text-blue-900 dark:text-blue-300">
                          {{ revMostrarIdManual() ? 'Ocultar ingreso manual de ID ERP' : 'Conciliación avanzada: ingresar ID de pago ERP manualmente' }}
                        </button>
                        @if (revMostrarIdManual()) {
                          <div class="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-blue-200 bg-blue-50/50 p-2 dark:border-blue-800 dark:bg-blue-900/20">
                            <label for="rev-pago-erp-manual" class="text-[11px] font-medium text-gray-700 dark:text-gray-200">
                              ID Pago ERP (entero):
                            </label>
                            <input id="rev-pago-erp-manual" type="number" min="1" step="1"
                                   placeholder="Ej. 9001"
                                   [disabled]="revEnvioBloqueado()"
                                   [value]="revPagoErpManualInput()"
                                   (input)="actualizarPagoErpManual(asValue($event))"
                                   class="h-7 w-36 rounded border border-gray-300 bg-white px-2 font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"/>
                            <span class="text-[10px] text-gray-500 dark:text-gray-400">
                              Use solo si el pago legítimo está fuera de ±7 días. El servidor validará vigencia, pagador y monto exacto.
                            </span>
                          </div>
                        }
                      </div>
                    }
                    @if (revErroresCampos()['rev-candidatos-erp']) {
                      <p class="font-semibold text-red-600 dark:text-red-400">{{ revErroresCampos()['rev-candidatos-erp'] }}</p>
                    }
                  </div>
                }

                <!-- 3. Verificaciones contextuales humanas (nunca premarcadas) -->
                <div class="space-y-1.5">
                  <div class="text-[11px] font-semibold text-gray-700 dark:text-gray-200">
                    2. Verificaciones confirmadas manualmente *
                  </div>
                  <div class="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    @for (v of verificacionesRequeridas(); track v.campo) {
                      <label class="flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs"
                             [class]="revErroresCampos()[v.idDom]
                               ? 'border-red-400 bg-red-50 dark:border-red-700 dark:bg-red-900/20'
                               : 'border-gray-200 bg-gray-50/60 dark:border-gray-700 dark:bg-gray-800/60'">
                        <input type="checkbox"
                               [id]="v.idDom"
                               [checked]="revVerificaciones()[v.campo]"
                               [disabled]="revEnvioBloqueado()"
                               [attr.aria-invalid]="revErroresCampos()[v.idDom] ? 'true' : 'false'"
                               [attr.aria-describedby]="revErroresCampos()[v.idDom] ? v.idDom + '-err' : null"
                               (change)="actualizarVerificacion(v.campo, asChecked($event))"/>
                        <span>{{ v.etiqueta }}</span>
                      </label>
                      @if (revErroresCampos()[v.idDom]) {
                        <span [id]="v.idDom + '-err'" class="text-[11px] text-red-600 dark:text-red-400 sm:col-span-2">
                          {{ revErroresCampos()[v.idDom] }}
                        </span>
                      }
                    }
                  </div>
                </div>

                <!-- 4. Observaciones adicionales / sustento obligatorio -->
                <div class="space-y-1">
                  <label for="rev-observaciones" class="block text-[11px] font-semibold text-gray-700 dark:text-gray-200">
                    3. {{ sustentoRequeridoInfo().requerido ? 'Sustento detallado obligatorio (mín. ' + sustentoRequeridoInfo().minimoCaracteres + ' car.) *' : 'Observaciones adicionales (opcional)' }}
                  </label>
                  <textarea id="rev-observaciones"
                            rows="2"
                            [disabled]="revEnvioBloqueado()"
                            [value]="revObservacionesAdicionales()"
                            [attr.aria-invalid]="revErroresCampos()['rev-observaciones'] ? 'true' : 'false'"
                            [attr.aria-describedby]="revErroresCampos()['rev-observaciones'] ? 'rev-observaciones-err' : null"
                            [placeholder]="sustentoRequeridoInfo().requerido ? 'Describa el sustento documental que respalda esta decisión…' : 'Opcional: agregue contexto adicional si corresponde…'"
                            (input)="revObservacionesAdicionales.set(asTextareaValue($event))"
                            class="w-full rounded-lg border px-2.5 py-1.5 text-xs dark:bg-gray-700 dark:text-white"
                            [class]="revErroresCampos()['rev-observaciones'] ? 'border-red-500 bg-red-50/40' : 'border-gray-300 dark:border-gray-600'"></textarea>
                  @if (revErroresCampos()['rev-observaciones']) {
                    <p id="rev-observaciones-err" class="text-[11px] font-semibold text-red-600 dark:text-red-400">
                      {{ revErroresCampos()['rev-observaciones'] }}
                    </p>
                  }
                </div>

                <!-- 5. Vista previa de evidencia y motivo generados automáticamente -->
                <div class="space-y-1.5 rounded-lg border border-gray-200 bg-gray-50 p-2.5 text-[11px] dark:border-gray-700 dark:bg-gray-800/70">
                  <div class="font-semibold text-gray-700 dark:text-gray-200">
                    Vista previa del registro de auditoría (solo incluye verificaciones confirmadas)
                  </div>
                  <div>
                    <span class="font-semibold text-gray-600 dark:text-gray-300">Motivo:</span>
                    <span class="ml-1 text-gray-800 dark:text-gray-100">{{ evidenciaYMotivoGenerados().motivo }}</span>
                  </div>
                  @if (evidenciaYMotivoGenerados().evidencia) {
                    <div>
                      <span class="font-semibold text-gray-600 dark:text-gray-300">Evidencia:</span>
                      <span class="ml-1 text-gray-800 dark:text-gray-100">{{ evidenciaYMotivoGenerados().evidencia }}</span>
                    </div>
                  }
                </div>

                <div class="flex flex-wrap items-center justify-end gap-2 pt-1 text-[11px] text-gray-500 dark:text-gray-400">
                  Los botones de confirmación permanecen siempre visibles en el pie de esta ventana.
                </div>
              </div>
            }

            <div class="space-y-1 text-xs text-gray-800 dark:text-gray-100">
              <div class="font-bold text-gray-900 dark:text-white">Historial de versiones ({{ det.versiones.length }})</div>
              @for (v of det.versiones; track v.id) {
                <div class="rounded bg-gray-50 px-2.5 py-1.5 text-gray-800 dark:bg-gray-800 dark:text-gray-100">
                  <div>
                    v{{ v.version_numero }} · {{ v.tipo_evento }}
                    ({{ v.estado_anterior ? etiquetaEstadoCodigo(v.estado_anterior) : '-' }} → {{ etiquetaEstadoCodigo(v.estado_nuevo) }})
                    · {{ v.motivo }} · {{ v.actor_nombre ?? '-' }}
                  </div>
                  @if (v.snapshot_antes && v.snapshot_despues) {
                    <div class="mt-0.5 font-mono text-[11px] text-gray-500 dark:text-gray-400">
                      Antes: total={{ v.snapshot_antes['total_general'] }} fecha={{ v.snapshot_antes['fecha_recibo'] }} → Después: total={{ v.snapshot_despues['total_general'] }} fecha={{ v.snapshot_despues['fecha_recibo'] }}
                    </div>
                  }
                </div>
              }
            </div>
            </div>

            <!-- Región 3: Pie fijo dentro del modal (UX-002.03) -->
            <div id="modal-rh-footer" class="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/70">
              <button type="button" (click)="cerrarModalDetalle()"
                      [disabled]="revEstadoEnvio() === 'procesando' || guardando()"
                      class="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
                Cerrar
              </button>
              <div class="flex flex-wrap items-center gap-2">
                @if (revEstadoEnvio() === 'incierto') {
                  <button type="button" (click)="verificarEstadoPersistidoRevision()"
                          [disabled]="verificandoPersistencia()"
                          class="rounded-lg bg-amber-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-800 disabled:opacity-50">
                    {{ verificandoPersistencia() ? 'Verificando…' : 'Verificar resultado nuevamente' }}
                  </button>
                  <button type="button" (click)="salirConResultadoIncierto()"
                          [disabled]="verificandoPersistencia()"
                          class="rounded-lg border border-amber-800 bg-white px-3.5 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:bg-gray-800 dark:text-amber-100">
                    Salir sin reenviar
                  </button>
                } @else if (auth.esAdmin() && !modoEdicionDetalle() && (!det.cabecera.regularizacion_tarjetas || regularizacionHabilitada())) {
                  <button type="button" (click)="aplicarRevision(false)"
                          [disabled]="revEnvioBloqueado()"
                          class="rounded-lg border border-brand-600 bg-white px-3.5 py-2 text-xs font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50 dark:bg-gray-800 dark:text-brand-300">
                    {{ revEstadoEnvio() === 'procesando' ? 'Procesando…' : 'Confirmar revisión' }}
                  </button>
                  <button type="button" (click)="aplicarRevision(true)"
                          [disabled]="revEnvioBloqueado()"
                          class="rounded-lg bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                    {{ revEstadoEnvio() === 'procesando' ? 'Procesando…' : 'Confirmar y siguiente pendiente' }}
                  </button>
                }
              </div>
            </div>
          </div>
        </div>
      }

      <!-- MODAL NUEVO / EDITAR TALONARIO SIMPLIFICADO (UX-002.05 / 06 / 07) -->
      @if (modalTalonarioAbierto()) {
        <div class="fixed inset-0 z-[100000] flex items-center justify-center overflow-hidden bg-black/55 p-3 overscroll-contain sm:p-6"
             (keydown.escape)="cerrarModalTalonario()">
          <div class="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-2xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl outline-none dark:bg-gray-dark sm:max-h-[calc(100dvh-3rem)]"
               role="dialog" aria-modal="true" aria-labelledby="modal-tal-titulo">
            <div class="flex shrink-0 items-center justify-between border-b border-gray-200 px-5 py-3.5 dark:border-gray-700">
              <div>
                <h3 id="modal-tal-titulo" class="text-base font-bold text-gray-800 dark:text-white">
                  {{ editandoTalonarioId() ? 'Editar talonario registrado' : 'Nuevo talonario físico' }}
                </h3>
                <p class="text-[11px] text-gray-500 dark:text-gray-400">
                  {{ editandoTalonarioId() ? 'Se conservan el código, la serie y las fechas almacenadas salvo que las modifique en Configuración avanzada.' : 'Complete los 5 datos principales. Los identificadores internos se generan automáticamente.' }}
                </p>
              </div>
              <button type="button" (click)="cerrarModalTalonario()" [disabled]="guardandoTalonario()" aria-label="Cerrar ventana"
                      class="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-semibold hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200">
                ✕
              </button>
            </div>

            <div class="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4 text-xs">
              @if (talonarioErrorModal()) {
                <div role="alert" aria-live="assertive"
                     class="rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 font-medium text-red-800 dark:border-red-700 dark:bg-red-900/40 dark:text-red-200">
                  {{ talonarioErrorModal() }}
                </div>
              }

              <!-- 5 campos principales -->
              <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label for="tal-mes" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">1. Mes *</label>
                  <select id="tal-mes"
                          class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="talMes()" (change)="talMes.set(asNumberOrZero($event) || 1)">
                    @for (m of mesesAuditoria; track m.numero) {
                      <option [value]="m.numero">{{ m.nombre }}</option>
                    }
                  </select>
                </div>
                <div>
                  <label for="tal-anio" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">2. Año *</label>
                  <input id="tal-anio" type="number" min="2020" max="2035"
                         class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="talAnio()" (input)="talAnio.set(asNumberOrZero($event) || 2026)"/>
                </div>
                <div class="sm:col-span-2">
                  <label for="tal-tipo" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">3. Tipo de talonario *</label>
                  <select id="tal-tipo"
                          class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                          [value]="nuevoTalTipo()" (change)="cambiarTipoTalonarioModal(asValue($event))">
                    @for (tp of tiposTalonarioSimplificado; track tp.valor) {
                      <option [value]="tp.valor">{{ tp.etiqueta }}</option>
                    }
                    @if (nuevoTalTipo() === 'tercero') {
                      <option value="tercero">Terceros (existente)</option>
                    }
                  </select>
                </div>
                <div>
                  <label for="tal-desde" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">4. Primer número de recibo *</label>
                  <input id="tal-desde" type="text" inputmode="numeric" placeholder="Ej. 030260"
                         class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 font-mono dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="talDesdeTexto()" (input)="talDesdeTexto.set(asValue($event))"/>
                </div>
                <div>
                  <label for="tal-hasta" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">5. Último número de recibo *</label>
                  <input id="tal-hasta" type="text" inputmode="numeric" placeholder="Ej. 030402"
                         class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 font-mono dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                         [value]="talHastaTexto()" (input)="talHastaTexto.set(asValue($event))"/>
                </div>
              </div>

              <!-- Tarjeta de resumen en vivo -->
              <div class="rounded-xl border border-brand-200 bg-brand-50/60 p-3.5 dark:border-brand-800 dark:bg-brand-900/20">
                <div class="text-[11px] font-bold uppercase tracking-wide text-brand-700 dark:text-brand-300">Resumen del talonario</div>
                <div class="mt-2 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div>
                    <span class="block text-[10px] text-gray-500">Nombre visible</span>
                    <strong class="text-gray-800 dark:text-white">{{ resumenTalonarioModal().nombreVisible }}</strong>
                  </div>
                  <div>
                    <span class="block text-[10px] text-gray-500">Código interno</span>
                    <strong class="font-mono text-gray-800 dark:text-white">{{ resumenTalonarioModal().codigoSugerido }}</strong>
                  </div>
                  <div>
                    <span class="block text-[10px] text-gray-500">Rango</span>
                    <strong class="font-mono text-gray-800 dark:text-white">{{ resumenTalonarioModal().rangoFormateado ?? 'Por completar' }}</strong>
                  </div>
                  <div>
                    <span class="block text-[10px] text-gray-500">Capacidad teórica</span>
                    <strong class="text-gray-800 dark:text-white">
                      {{ resumenTalonarioModal().capacidadRango !== null ? resumenTalonarioModal().capacidadRango + ' folios' : '—' }}
                    </strong>
                  </div>
                </div>
                <p class="mt-2 text-[10px] text-gray-600 dark:text-gray-300">
                  Nota: la capacidad teórica del rango no acredita recibos efectivamente emitidos ni reemplaza la meta confirmada.
                </p>
              </div>

              <!-- R1-C2: Advertencias preventivas de solapamiento (activos e inactivos) -->
              @if (advertenciasTalonarioModal().length > 0) {
                <div role="status" aria-live="polite" class="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-[11px] text-amber-900 dark:border-amber-700 dark:bg-amber-900/30 dark:text-amber-100">
                  <div class="font-bold">Advertencias preventivas de rango y serie</div>
                  @for (adv of advertenciasTalonarioModal(); track adv.talonarioCodigo + ':' + adv.nivel) {
                    <p>{{ adv.mensaje }}</p>
                  }
                </div>
              }

              <!-- Sección colapsable Configuración avanzada -->
              <div class="rounded-xl border border-gray-200 dark:border-gray-700">
                <button type="button" (click)="talAvanzadaAbierta.set(!talAvanzadaAbierta())"
                        class="flex w-full items-center justify-between px-4 py-2.5 text-left font-semibold text-gray-700 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-800">
                  <span>Configuración avanzada</span>
                  <span class="text-[11px] text-gray-500 dark:text-gray-400">{{ talAvanzadaAbierta() ? 'Ocultar ▲' : 'Mostrar ▼' }}</span>
                </button>
                @if (talAvanzadaAbierta()) {
                  <div class="grid grid-cols-1 gap-3 border-t border-gray-200 p-4 sm:grid-cols-2 dark:border-gray-700">
                    <div>
                      <label for="tal-codigo" class="mb-1 block text-[11px] text-gray-500 dark:text-gray-300">Código interno</label>
                      <input id="tal-codigo" type="text"
                             class="h-8 w-full rounded border border-gray-300 px-2 font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="nuevoTalCodigo()" (input)="nuevoTalCodigo.set(asValue($event))"/>
                    </div>
                    <div>
                      <label for="tal-serie" class="mb-1 block text-[11px] text-gray-500 dark:text-gray-300">Serie física (protegida)</label>
                      <input id="tal-serie" type="text" [readonly]="true"
                             class="h-8 w-full cursor-not-allowed rounded border border-gray-300 bg-gray-100 px-2 font-mono text-xs text-gray-700 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-300"
                             [value]="editandoTalonarioId() !== null ? nuevoTalSerie() : resumenTalonarioModal().serieInterna"/>
                      <p class="mt-0.5 text-[10px] text-gray-500 dark:text-gray-400">
                        Derivada del tipo o preservada del registro original. Los sufijos -2/-3 solo diferencian códigos internos.
                      </p>
                    </div>
                    <div>
                      <label for="tal-ambito" class="mb-1 block text-[11px] text-gray-500">Ámbito / Libro</label>
                      <input id="tal-ambito" type="text"
                             class="h-8 w-full rounded border border-gray-300 px-2 font-mono text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="nuevoTalAmbito()" (input)="nuevoTalAmbito.set(asValue($event))"/>
                    </div>
                    <div class="flex items-end pb-1">
                      <label class="flex items-center gap-2 text-xs text-gray-700 dark:text-gray-200">
                        <input type="checkbox" [checked]="nuevoTalActivo()" (change)="nuevoTalActivo.set(asChecked($event))"/>
                        Talonario activo
                      </label>
                    </div>
                    <div>
                      <label for="tal-inicio" class="mb-1 block text-[11px] text-gray-500">Inicio autorizado de emisión</label>
                      <input id="tal-inicio" type="date"
                             class="h-8 w-full rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="nuevoTalInicio()" (input)="nuevoTalInicio.set(asValue($event))"/>
                    </div>
                    <div>
                      <label for="tal-corte" class="mb-1 block text-[11px] text-gray-500">Corte real de emisión (opcional, no inventar)</label>
                      <input id="tal-corte" type="date"
                             class="h-8 w-full rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="nuevoTalCorte()" (input)="nuevoTalCorte.set(asValue($event))"/>
                    </div>
                    <div class="sm:col-span-2">
                      <label for="tal-obs" class="mb-1 block text-[11px] text-gray-500">Observaciones (opcional)</label>
                      <input id="tal-obs" type="text" placeholder="Notas internas del lote físico…"
                             class="h-8 w-full rounded border border-gray-300 px-2 text-xs dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                             [value]="nuevoTalObservacion()" (input)="nuevoTalObservacion.set(asValue($event))"/>
                    </div>
                  </div>
                }
              </div>
            </div>

            <div class="flex shrink-0 items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/70">
              <button type="button" (click)="cerrarModalTalonario()" [disabled]="guardandoTalonario()"
                      class="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
                Cancelar
              </button>
              <button type="button" (click)="crearTalonario()" [disabled]="guardandoTalonario()"
                      class="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                {{ guardandoTalonario() ? 'Guardando…' : (editandoTalonarioId() ? 'Actualizar talonario' : 'Guardar talonario') }}
              </button>
            </div>
          </div>
        </div>
      }

      <!-- MODAL CONFIGURAR META DE AVANCE (UX-002.09) -->
      @if (modalMetaAbierto()) {
        <div class="fixed inset-0 z-[100000] flex items-center justify-center overflow-hidden bg-black/55 p-3 overscroll-contain sm:p-6"
             (keydown.escape)="cerrarModalMeta()">
          <div class="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-2xl outline-none dark:bg-gray-dark sm:max-h-[calc(100dvh-3rem)]"
               role="dialog" aria-modal="true" aria-labelledby="modal-meta-titulo">
            <div class="flex shrink-0 items-center justify-between border-b border-gray-200 px-5 py-3.5 dark:border-gray-700">
              <div>
                <h3 id="modal-meta-titulo" class="text-base font-bold text-gray-800 dark:text-white">Confirmar meta de avance</h3>
                <p class="text-[11px] text-gray-500 dark:text-gray-400">
                  Ejercicio {{ panelAnio() }} · {{ panelMesMeta() ? nombreMes(panelMesMeta()!) : 'Anual' }}
                  @if (panelTalonarioId()) { · Talonario #{{ panelTalonarioId() }} }
                </p>
              </div>
              <button type="button" (click)="cerrarModalMeta()" [disabled]="guardandoMeta()" aria-label="Cerrar ventana"
                      class="rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-semibold hover:bg-gray-100 dark:border-gray-600 dark:text-gray-200">
                ✕
              </button>
            </div>

            <div class="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 py-4 text-xs">
              @if (metaErrorModal()) {
                <div role="alert" aria-live="assertive"
                     class="rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 font-medium text-red-800 dark:border-red-700 dark:bg-red-900/40 dark:text-red-200">
                  {{ metaErrorModal() }}
                </div>
              }
              <p class="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-800 dark:border-amber-800 dark:bg-amber-900/20 dark:text-amber-200">
                La meta debe ser confirmada manualmente con evidencia o fuente física. No se genera automáticamente a partir del rango numérico del talonario.
              </p>
              <div>
                <label for="meta-cantidad" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">Cantidad esperada confirmada *</label>
                <input id="meta-cantidad" type="number" min="1"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="metaCantidad()" (input)="metaCantidad.set(asNumberOrZero($event))"/>
              </div>
              <div>
                <label for="meta-cierre" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">Monto de cierre de referencia (opcional)</label>
                <input id="meta-cierre" type="number" step="0.01"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="metaCierre() ?? ''" (input)="metaCierre.set(asNumberOrNull($event))"/>
              </div>
              <div>
                <label for="meta-fuente" class="mb-1 block font-semibold text-gray-700 dark:text-gray-200">Fuente de confirmación *</label>
                <input id="meta-fuente" type="text" placeholder="Ej. Conteo físico de talonarios archivados"
                       class="h-9 w-full rounded-lg border border-gray-300 bg-gray-50 px-2.5 dark:border-gray-600 dark:bg-gray-700 dark:text-white"
                       [value]="metaFuente()" (input)="metaFuente.set(asValue($event))"/>
              </div>
            </div>

            <div class="flex shrink-0 items-center justify-end gap-2 border-t border-gray-200 bg-gray-50 px-5 py-3 dark:border-gray-700 dark:bg-gray-900/70">
              <button type="button" (click)="cerrarModalMeta()" [disabled]="guardandoMeta()"
                      class="rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-100 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-800 dark:text-gray-200">
                Cancelar
              </button>
              <button type="button" (click)="guardarMeta()" [disabled]="guardandoMeta()"
                      class="rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-700 disabled:opacity-50">
                {{ guardandoMeta() ? 'Guardando…' : 'Guardar meta' }}
              </button>
            </div>
          </div>
        </div>
      }
    </div>
  `,
})
export class RecibosHistoricosComponent implements OnInit, OnDestroy {
  private readonly svc = inject(RecibosHistoricosService);
  private readonly route = inject(ActivatedRoute, { optional: true });
  private queryParamSub?: Subscription;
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
  readonly solicitudIncierta = signal(false);
  readonly bloqueadoEnvio = computed(() => this.guardando() || this.solicitudIncierta());

  readonly talonarios = signal<TalonarioHistorico[]>([]);
  readonly conceptos = signal<ConceptoCatalogoItem[]>([]);
  readonly personas = signal<PersonaCatalogoItem[]>([]);
  readonly puestos = signal<PuestoCatalogoItem[]>([]);

  // Captura
  readonly talonarioId = signal<number | null>(null);
  readonly numeroFisico = signal('');
  readonly fechaRecibo = signal('2026-01-02');
  readonly tipoPagador = signal<TipoPagadorHistorico>('socio');
  readonly regularizacionHabilitada = signal(false);
  readonly capturaRegularizacion = signal(false);
  readonly datosRegularizacion = signal<RegularizacionTarjetas>(this.regularizacionVacia());
  readonly busquedaPersona = signal('');
  readonly personaId = signal<number | null>(null);
  readonly terceroNombre = signal('');
  readonly puestoId = signal<number | null>(null);
  readonly mantenerPagador = signal(false);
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
    const q = this.busquedaPersona().trim().toLowerCase();
    return this.personas().filter(
      p => p.tipo === t && (!q || p.nombre.toLowerCase().includes(q) || (p.dni ?? '').toLowerCase().includes(q)),
    );
  });

  readonly resumenLineas = computed(() => calcularResumenLineas(this.lineas()));

  // Búsqueda, paginación y revisión
  readonly pageSize = 50;
  readonly paginaActual = signal(0);
  readonly totalRecibos = signal(0);
  readonly buscandoLista = signal(false);
  private buscarSeq = 0;
  private panelSeq = 0;
  readonly filtroAnio = signal(2026);
  readonly filtroMes = signal<number | null>(null);
  readonly filtroTipoPagador = signal('');
  readonly filtroDesde = signal('2026-01-01');
  readonly filtroHasta = signal('2026-12-31');
  readonly filtroTalonarioId = signal<number | null>(null);
  readonly filtroTexto = signal('');
  readonly filtroEstado = signal('');
  readonly filtroMetodo = signal('');
  readonly listaRecibos = signal<ReciboHistoricoResumen[]>([]);
  readonly detalleActual = signal<Awaited<ReturnType<RecibosHistoricosService['obtenerDetalle']>> | null>(null);
  readonly modoEdicionDetalle = signal(false);
  readonly edFecha = signal('');
  readonly edPuestoId = signal<number | null>(null);
  readonly edFuente = signal('');
  readonly edLineas = signal<LineaReciboHistorico[]>([]);
  readonly edMotivo = signal('');
  readonly edRegularizacion = signal<RegularizacionTarjetas>(this.regularizacionVacia());
  readonly edObservacion = signal('');
  readonly edExcepcion = signal(false);
  readonly edExcepcionMotivo = signal('');

  readonly avisoReciboFisicoNoAcredita = AVISO_RECIBO_FISICO_NO_ACREDITA_AUSENCIA;

  // Estado de revisión UX-001 (modal inline, verificaciones humanas, evidencia auto y seguridad)
  readonly revOpcion = signal<ResultadoRevisionOpcion>('INGRESO_FALTANTE');
  readonly revEstado = signal<EstadoReciboHistorico>('RECONOCIDO_FALTANTE');
  readonly revPagoErpId = signal<number | null>(null);
  readonly revPagoErpManualInput = signal('');
  readonly revMostrarIdManual = signal(false);
  readonly revCandidatoSeleccionado = signal<CandidatoErpItem | null>(null);
  readonly revSaldoInicial = signal(false);
  readonly revEvidencia = signal('');
  readonly revMotivo = signal('');
  readonly revObservacionesAdicionales = signal('');
  readonly revVerificaciones = signal<VerificacionesRevision>(crearVerificacionesVacias());
  readonly revCandidatos = signal<CandidatoErpItem[]>([]);
  readonly revBuscandoCandidatos = signal(false);
  readonly revBusquedaErpEjecutada = signal(false);
  readonly revEstadoEnvio = signal<EstadoEnvioRevision>('inactivo');
  readonly revOrigenConfirmacion = signal<OrigenConfirmacionRevision>(null);
  readonly revMensajeEstado = signal<string | null>(null);
  readonly revErroresCampos = signal<Record<string, string>>({});
  readonly modalError = signal<string | null>(null);
  readonly modalMensajeOk = signal<string | null>(null);
  readonly verificandoPersistencia = signal(false);
  readonly revMarcaInciertaPendiente = signal<MarcaInciertaLocal | null>(null);
  private revSnapshotPrevio: SnapshotRevisionPrevia | null = null;
  private revPayloadEsperado: ExpectativaRevision | null = null;
  private detalleSeq = 0;
  private candidatosSeq = 0;
  private persistenciaSeq = 0;
  private elementoInvocadorModal: HTMLElement | null = null;

  readonly revEnvioBloqueado = computed(
    () =>
      this.revEstadoEnvio() === 'procesando' ||
      this.revEstadoEnvio() === 'incierto' ||
      this.revMarcaInciertaPendiente() !== null ||
      this.guardando(),
  );

  readonly opcionesRevisionDisponibles = computed(() =>
    obtenerOpcionesRevision(Boolean(this.detalleActual()?.cabecera.regularizacion_tarjetas)),
  );
  readonly opcionesRevisionPrincipales = computed(() =>
    this.opcionesRevisionDisponibles().filter(o => o.grupo === 'principal'),
  );
  readonly opcionesRevisionSecundarias = computed(() =>
    this.opcionesRevisionDisponibles().filter(o => o.grupo === 'secundario'),
  );
  readonly verificacionesRequeridas = computed(() =>
    obtenerVerificacionesRequeridas(
      this.revOpcion(),
      Boolean(this.detalleActual()?.cabecera.regularizacion_tarjetas),
    ),
  );
  readonly sustentoRequeridoInfo = computed(() => {
    const det = this.detalleActual();
    if (!det) return { requerido: false, minimoCaracteres: 0, motivo: null };
    return requiereSustentoDetallado(this.revOpcion(), det.cabecera);
  });
  readonly evidenciaYMotivoGenerados = computed(() => {
    const det = this.detalleActual();
    if (!det) return { evidencia: null, motivo: '', verificacionesConfirmadas: [] as string[] };
    return generarEvidenciaYMotivoRevision({
      cabecera: det.cabecera,
      detalle: det.detalle,
      opcion: this.revOpcion(),
      verificaciones: this.revVerificaciones(),
      candidatoErp: this.revCandidatoSeleccionado(),
      pagoErpId: this.revPagoErpId(),
      observacionesAdicionales: this.revObservacionesAdicionales(),
    });
  });
  readonly indicadoresPagina = computed(() => {
    const items = this.listaRecibos();
    return {
      pendientes: items.filter(r => r.estado === 'REGISTRADO_PENDIENTE' || r.estado === 'BORRADOR').length,
      observados: items.filter(r => r.estado === 'OBSERVADO').length,
      conciliados: items.filter(r => r.estado === 'CONCILIADO_EXISTENTE').length,
      reconocidos: items.filter(r => r.estado === 'RECONOCIDO_FALTANTE').length,
    };
  });
  readonly pendientesRestantesEnPagina = computed(() => {
    const actualId = this.detalleActual()?.cabecera.id;
    return this.listaRecibos().filter(
      r => r.id !== actualId && (r.estado === 'REGISTRADO_PENDIENTE' || r.estado === 'OBSERVADO'),
    ).length;
  });

  // Panel de avance y configuración (UX-002.05 a UX-002.09)
  readonly mesesAuditoria = MESES_AUDITORIA;
  readonly tiposTalonarioSimplificado = TIPOS_TALONARIO_SIMPLIFICADO;
  readonly panelAnio = signal(2026);
  readonly panelModoFecha = signal<'original' | 'digitacion'>('original');
  readonly panelTipoPagador = signal('');
  readonly panelTalonarioId = signal<number | null>(null);
  readonly panelMesMeta = signal<number | null>(null);
  readonly panel = signal<PanelAvanceResponse | null>(null);

  readonly modalTalonarioAbierto = signal(false);
  readonly talAvanzadaAbierta = signal(false);
  readonly guardandoTalonario = signal(false);
  readonly talonarioErrorModal = signal<string | null>(null);
  readonly talMes = signal(1);
  readonly talAnio = signal(2026);
  readonly talDesdeTexto = signal('');
  readonly talHastaTexto = signal('');
  readonly nuevoTalCodigo = signal('');
  readonly nuevoTalSerie = signal('');
  readonly nuevoTalAmbito = signal('2026');
  readonly nuevoTalTipo = signal('socio');
  readonly nuevoTalInicio = signal('2026-01-01');
  readonly nuevoTalCorte = signal('');
  readonly nuevoTalDesde = signal<number | null>(null);
  readonly nuevoTalHasta = signal<number | null>(null);
  readonly nuevoTalActivo = signal(true);
  readonly nuevoTalObservacion = signal('');
  readonly nuevoTalOperadorId = signal<string | null>(null);
  readonly editandoTalonarioId = signal<number | null>(null);

  readonly modalMetaAbierto = signal(false);
  readonly guardandoMeta = signal(false);
  readonly metaErrorModal = signal<string | null>(null);
  readonly metaCantidad = signal(100);
  readonly metaCierre = signal<number | null>(null);
  readonly metaFuente = signal('');

  readonly talonariosFiltradosPanel = computed(() => {
    const tipo = this.panelTipoPagador().trim().toLowerCase();
    const lista = this.talonarios();
    if (!tipo) return lista;
    return lista.filter(t => t.tipo_pagador_objetivo === tipo || t.tipo_pagador_objetivo === 'mixto');
  });

  readonly advertenciasTalonarioModal = computed(() =>
    detectarAdvertenciasSolapamientoTalonario({
      editandoId: this.editandoTalonarioId(),
      tipo: this.nuevoTalTipo(),
      serie:
        this.editandoTalonarioId() !== null
          ? this.nuevoTalSerie()
          : derivarSerieInterna(this.nuevoTalTipo()),
      folioDesdeTexto: this.talDesdeTexto(),
      folioHastaTexto: this.talHastaTexto(),
      talonariosExistentes: this.talonarios(),
    }),
  );

  readonly resumenTalonarioModal = computed(() => {
    const editId = this.editandoTalonarioId();
    const otrosCodigos = this.talonarios()
      .filter(t => t.id !== editId)
      .map(t => t.codigo_talonario);
    return construirResumenTalonario({
      tipo: this.nuevoTalTipo(),
      mes: this.talMes(),
      anio: this.talAnio(),
      folioDesdeTexto: this.talDesdeTexto(),
      folioHastaTexto: this.talHastaTexto(),
      codigosExistentes: otrosCodigos,
      codigoPersonalizado: this.nuevoTalCodigo(),
      seriePersonalizada: this.nuevoTalSerie(),
      ambitoPersonalizado: this.nuevoTalAmbito(),
    });
  });

  // Reporte
  readonly repDesde = signal('2026-01-01');
  readonly repHasta = signal('2026-12-31');
  readonly reporte = signal<ReporteIngresosHistoricosResponse | null>(null);

  async ngOnInit(): Promise<void> {
    const [catsRes, talsRes, capacidad] = await Promise.allSettled([
      this.svc.cargarCatalogos(), this.svc.listarTalonarios(), this.svc.cargarCapacidadRegularizacion(),
    ]);
    this.regularizacionHabilitada.set(capacidad.status === 'fulfilled' && capacidad.value);
    const errores: string[] = [];
    if (catsRes.status === 'fulfilled') {
      this.conceptos.set(catsRes.value.conceptos);
      this.personas.set(catsRes.value.personas);
      this.puestos.set(catsRes.value.puestos);
    } else {
      errores.push(catsRes.reason instanceof Error ? catsRes.reason.message : 'Error cargando catálogos.');
    }
    if (talsRes.status === 'fulfilled') {
      this.talonarios.set(talsRes.value);
      if (talsRes.value.length > 0 && !this.talonarioId()) {
        this.talonarioId.set(talsRes.value[0].id);
        this.numeroFisico.set(sugerirSiguienteNumeroFisico(talsRes.value[0].ultimo_numero_fisico));
      }
    } else {
      errores.push(talsRes.reason instanceof Error ? talsRes.reason.message : 'Error cargando talonarios.');
    }
    if (errores.length > 0) {
      this.errorGlobal.set(errores.join(' | '));
    }

    // FIN-A1-04: Apertura reactiva e inequívoca por identificador documental (?reciboId=<id>)
    const qp$ = this.route?.queryParamMap;
    if (qp$ && typeof qp$.subscribe === 'function') {
      this.queryParamSub = qp$.subscribe((qp) => {
        void this.procesarReciboIdParam(qp.get('reciboId'));
      });
    } else {
      await this.procesarReciboIdParam(this.route?.snapshot?.queryParamMap?.get('reciboId'));
    }
  }

  ngOnDestroy(): void {
    this.queryParamSub?.unsubscribe();
  }

  private async procesarReciboIdParam(reciboIdRaw: string | null | undefined): Promise<void> {
    if (reciboIdRaw === null || reciboIdRaw === undefined || reciboIdRaw.trim() === '') {
      return;
    }
    const parsedId = Number(reciboIdRaw.trim());
    if (!Number.isInteger(parsedId) || parsedId <= 0) {
      this.detalleSeq++;
      this.detalleActual.set(null);
      this.tabActiva.set('revision');
      this.errorGlobal.set('Identificador de recibo histórico inválido.');
      return;
    }
    // Limpiar detalle previo inmediatamente para nunca mostrar el documento anterior
    this.detalleActual.set(null);
    this.errorGlobal.set(null);
    this.tabActiva.set('revision');
    await this.abrirDetalle(parsedId);
  }

  cambiarTab(id: 'captura' | 'revision' | 'panel' | 'reporte'): void {
    this.tabActiva.set(id);
    this.errorGlobal.set(null);
    if (id === 'revision' && this.listaRecibos().length === 0) void this.buscarRecibos(true);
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

  cambiarNaturaleza(regularizacion: boolean): void {
    if (this.bloqueadoEnvio()) return;
    this.capturaRegularizacion.set(regularizacion);
    this.candidatos.set(null);
    this.idempotencyKey.set(this.nuevaUuid());
    if (regularizacion && this.estadoInicial() === 'BORRADOR') {
      this.estadoInicial.set('REGISTRADO_PENDIENTE');
    }
  }

  cambiarTipoPagador(tipo: string): void {
    this.tipoPagador.set(tipo as TipoPagadorHistorico);
    this.personaId.set(null);
    this.busquedaPersona.set('');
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

  async verificarSiYaGuardado(): Promise<void> {
    // Recuperación inequívoca por idempotencyKey + payload original bloqueado en servidor;
    // evita falsos positivos por coincidencia parcial de número (ej. 123 vs 1234).
    await this.guardarRecibo(true);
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
    const talSel = this.talonarios().find(t => t.id === tid);
    const numRaw = this.numeroFisico().trim();
    if (talSel && /^\d{1,18}$/.test(numRaw)) {
      const n = Number(numRaw);
      if ((talSel.rango_desde !== null && n < talSel.rango_desde) || (talSel.rango_hasta !== null && n > talSel.rango_hasta)) {
        this.errorGlobal.set(
          `El folio "${numRaw}" (${n}) está fuera del rango del talonario ${talSel.codigo_talonario} (${talSel.rango_desde ?? '—'} a ${talSel.rango_hasta ?? '—'}).`,
        );
        return;
      }
    }
    this.guardando.set(true);
    try {
      const res = this.capturaRegularizacion() ? await this.svc.guardarRegularizacion({
        ...this.datosRegularizacion(),
        talonario_id: tid,
        numero_fisico: this.numeroFisico(),
        fecha_recibo: this.fechaRecibo(),
        fuente_documento: this.fuenteDocumento(),
        observacion: this.observacion() || null,
        estado_inicial: this.estadoInicial(),
        excepcion_fecha: this.excepcionFecha(),
        excepcion_motivo: this.excepcionMotivo() || null,
        motivo_anulacion: this.estadoInicial() === 'ANULADO' ? this.observacion() : null,
      }, { clave: this.idempotencyKey() }) : await this.svc.registrarRecibo({
        talonario_id: tid,
        numero_fisico: this.numeroFisico(),
        fecha_recibo: this.fechaRecibo(),
        tipo_pagador: this.tipoPagador(),
        socio_id: this.tipoPagador() === 'socio' ? this.personaId() : null,
        inquilino_id: this.tipoPagador() === 'inquilino' ? this.personaId() : null,
        tercero_nombre: this.tipoPagador() === 'tercero' ? this.terceroNombre() : null,
        tercero_documento: null,
        puesto_id: this.puestoId(),
        lineas: this.estadoInicial() === 'ANULADO' && this.resumenLineas().total <= 0 ? [] : this.lineas(),
        fuente_documento: this.fuenteDocumento(),
        archivo_caja_fecha: this.fechaRecibo(),
        observacion: this.observacion() || null,
        estado_inicial: this.estadoInicial(),
        excepcion_fecha: this.excepcionFecha(),
        excepcion_motivo: this.excepcionMotivo() || null,
        motivo_anulacion: this.estadoInicial() === 'ANULADO' ? this.observacion() : null,
        idempotency_key: this.idempotencyKey(),
      });
      this.solicitudIncierta.set(false);
      this.mensajeOk.set(
        `Recibo ${res.serie_fisica}-${res.numero_fisico} guardado (ID #${res.recibo_id}, ${res.estado}, Atribución: ${res.atribucion_estado}${res.idempotente ? ', reintento idempotente' : ''}).`,
      );
      if (continuarSiguiente) {
        this.reiniciarFormularioCaptura(res.numero_fisico);
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Error al guardar recibo histórico.';
      if (/fetch|network|timeout|aborted|failed/i.test(msg)) {
        this.solicitudIncierta.set(true);
      }
      this.errorGlobal.set(msg);
    } finally {
      this.guardando.set(false);
    }
  }

  private reiniciarFormularioCaptura(ultimoNumero: string): void {
    this.idempotencyKey.set(this.nuevaUuid());
    this.numeroFisico.set(sugerirSiguienteNumeroFisico(ultimoNumero));
    this.lineas.set([this.lineaVacia()]);
    this.datosRegularizacion.set(this.regularizacionVacia());
    this.observacion.set('');
    this.estadoInicial.set('REGISTRADO_PENDIENTE');
    this.excepcionFecha.set(false);
    this.excepcionMotivo.set('');
    this.candidatos.set(null);
    if (!this.mantenerPagador()) {
      this.personaId.set(null);
      this.terceroNombre.set('');
      this.puestoId.set(null);
      this.busquedaPersona.set('');
    }
  }

  cambiarFiltroAnio(anio: number | null): void {
    const a = anio && anio >= 2020 && anio <= 2035 ? anio : 2026;
    this.buscarSeq++;
    this.filtroAnio.set(a);
    const r = calcularRangoFechasMes(a, this.filtroMes());
    this.filtroDesde.set(r.desde);
    this.filtroHasta.set(r.hasta);
  }

  cambiarFiltroMes(mes: number | null): void {
    this.buscarSeq++;
    this.filtroMes.set(mes);
    const r = calcularRangoFechasMes(this.filtroAnio(), mes);
    this.filtroDesde.set(r.desde);
    this.filtroHasta.set(r.hasta);
  }

  async buscarRecibos(resetPagina = false): Promise<void> {
    const seq = ++this.buscarSeq;
    this.buscandoLista.set(true);
    this.errorGlobal.set(null);
    if (resetPagina) this.paginaActual.set(0);
    try {
      const res = await this.svc.listarRecibos({
        fecha_desde: this.filtroDesde(),
        fecha_hasta: this.filtroHasta(),
        talonario_id: this.filtroTalonarioId(),
        estado: this.filtroEstado(),
        tipo_pagador: this.filtroTipoPagador() || null,
        metodo_pago: this.filtroMetodo(),
        texto: this.filtroTexto(),
        limit: this.pageSize,
        offset: this.paginaActual() * this.pageSize,
      });
      if (seq !== this.buscarSeq) return;
      this.listaRecibos.set(res.items);
      this.totalRecibos.set(res.total_count);
    } catch (e) {
      if (seq !== this.buscarSeq) return;
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error listando recibos.');
    } finally {
      if (seq === this.buscarSeq) {
        this.buscandoLista.set(false);
      }
    }
  }

  paginaAnterior(): void {
    if (this.paginaActual() === 0) return;
    this.paginaActual.update(p => p - 1);
    void this.buscarRecibos(false);
  }

  paginaSiguiente(): void {
    if ((this.paginaActual() + 1) * this.pageSize >= this.totalRecibos()) return;
    this.paginaActual.update(p => p + 1);
    void this.buscarRecibos(false);
  }

  async abrirDetalle(id: number, preservarMensajeOk = false): Promise<void> {
    const seq = ++this.detalleSeq;
    this.candidatosSeq++;
    this.persistenciaSeq++;
    const estabaAbierto = this.detalleActual() !== null;
    if (!estabaAbierto && typeof document !== 'undefined') {
      this.elementoInvocadorModal = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }

    this.errorGlobal.set(null);
    this.modalError.set(null);
    if (!preservarMensajeOk) {
      this.modalMensajeOk.set(null);
    }
    this.modoEdicionDetalle.set(false);
    this.revCandidatos.set([]);
    this.revBuscandoCandidatos.set(false);
    this.revBusquedaErpEjecutada.set(false);
    this.revCandidatoSeleccionado.set(null);
    this.revPagoErpManualInput.set('');
    this.revMostrarIdManual.set(false);
    this.revVerificaciones.set(crearVerificacionesVacias());
    this.revObservacionesAdicionales.set('');
    this.revErroresCampos.set({});
    this.revEstadoEnvio.set('inactivo');
    this.revOrigenConfirmacion.set(null);
    this.revMensajeEstado.set(null);
    this.revMarcaInciertaPendiente.set(leerMarcaInciertaLocal(id));
    this.revSnapshotPrevio = null;
    this.revPayloadEsperado = null;
    try {
      const d = await this.svc.obtenerDetalle(id);
      if (seq !== this.detalleSeq) return;
      this.detalleActual.set(d);
      const opcionInicial = obtenerOpcionInicialDesdeCabecera(d.cabecera);
      this.aplicarOpcionInterna(opcionInicial);
      this.revMotivo.set('');
      this.revEvidencia.set(d.cabecera.evidencia_conciliacion ?? '');
      this.revPagoErpId.set(d.cabecera.pago_erp_vinculado_id);
      this.revSaldoInicial.set(
        d.cabecera.regularizacion_tarjetas ? false : Boolean(d.cabecera.saldo_inicial_cubierto),
      );
      if (!estabaAbierto) {
        this.enfocarElemento('modal-rh-contenedor');
      }
    } catch (e) {
      if (seq !== this.detalleSeq) return;
      const msg = e instanceof Error ? e.message : 'Error abriendo detalle.';
      if (this.detalleActual()) {
        this.modalError.set(msg);
      } else {
        this.errorGlobal.set(msg);
      }
    }
  }

  cerrarModalDetalle(): void {
    if (this.revEstadoEnvio() === 'procesando' || this.guardando()) return;
    if (this.revEstadoEnvio() === 'incierto') {
      this.enfocarElemento('btn-rh-salir-incierto');
      return;
    }
    this.limpiarYRestaurarCierreModal();
  }

  salirConResultadoIncierto(): void {
    const det = this.detalleActual();
    if (det && this.revSnapshotPrevio) {
      guardarMarcaInciertaLocal(det.cabecera.id, {
        versionPrevia: this.revSnapshotPrevio.versionActual,
        updatedAtPrevio: this.revSnapshotPrevio.updatedAt,
        registradoAt: new Date().toISOString(),
      });
      this.errorGlobal.set(
        `Advertencia: salió del recibo ${det.cabecera.serie_fisica}-${det.cabecera.numero_fisico} con resultado incierto. La operación podría haber sido registrada; consulte su estado e historial al reabrir antes de volver a enviar.`,
      );
    }
    this.limpiarYRestaurarCierreModal();
  }

  confirmarLecturaEstadoIncierto(): void {
    const det = this.detalleActual();
    if (det) {
      limpiarMarcaInciertaLocal(det.cabecera.id);
    }
    this.revMarcaInciertaPendiente.set(null);
    this.modalError.set(null);
  }

  private limpiarYRestaurarCierreModal(): void {
    this.detalleSeq++;
    this.candidatosSeq++;
    this.persistenciaSeq++;
    this.detalleActual.set(null);
    this.modalError.set(null);
    this.modalMensajeOk.set(null);
    this.revErroresCampos.set({});
    this.revEstadoEnvio.set('inactivo');
    this.revOrigenConfirmacion.set(null);
    this.revMarcaInciertaPendiente.set(null);
    this.revCandidatoSeleccionado.set(null);
    this.revPagoErpId.set(null);
    this.revPagoErpManualInput.set('');
    this.revMostrarIdManual.set(false);
    const inv = this.elementoInvocadorModal;
    this.elementoInvocadorModal = null;
    if (inv && typeof inv.focus === 'function') {
      setTimeout(() => inv.focus(), 0);
    }
  }

  onModalKeydown(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') {
      ev.preventDefault();
      if (this.revEstadoEnvio() === 'procesando' || this.guardando()) return;
      if (this.revEstadoEnvio() === 'incierto') {
        this.enfocarElemento('btn-rh-salir-incierto');
        return;
      }
      this.cerrarModalDetalle();
      return;
    }
    if (ev.key === 'Tab' && typeof document !== 'undefined') {
      const cont = document.getElementById('modal-rh-contenedor');
      if (cont) {
        const focusables = Array.from(
          cont.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter(el => el.offsetParent !== null || el === document.activeElement);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement;
          if (ev.shiftKey && (active === first || active === cont)) {
            ev.preventDefault();
            last.focus();
          } else if (!ev.shiftKey && active === last) {
            ev.preventDefault();
            first.focus();
          }
        }
      }
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter' && this.auth.esAdmin() && !this.modoEdicionDetalle()) {
      ev.preventDefault();
      if (this.revEnvioBloqueado()) return;
      void this.aplicarRevision(false);
    }
  }

  seleccionarOpcionRevision(opcion: ResultadoRevisionOpcion): void {
    if (this.revEnvioBloqueado()) return;
    const esReg = Boolean(this.detalleActual()?.cabecera.regularizacion_tarjetas);
    if (!esOpcionRevisionHabilitadaEnUI(opcion, esReg)) return;
    this.aplicarOpcionInterna(opcion);
    this.revErroresCampos.set({});
    this.modalError.set(null);
    this.revEstadoEnvio.set('inactivo');
  }

  private aplicarOpcionInterna(opcion: ResultadoRevisionOpcion): void {
    const cfg = obtenerConfigOpcionRevision(opcion);
    this.revOpcion.set(opcion);
    this.revEstado.set(cfg.estadoTecnico);
    this.revSaldoInicial.set(cfg.saldoInicialCubierto);
    if (opcion !== 'CONCILIAR_ERP') {
      this.revPagoErpId.set(null);
      this.revPagoErpManualInput.set('');
      this.revCandidatoSeleccionado.set(null);
      this.revMostrarIdManual.set(false);
    }
  }

  actualizarVerificacion(campo: keyof VerificacionesRevision, valor: boolean): void {
    this.revVerificaciones.update(v => ({ ...v, [campo]: valor }));
    const idDom = this.verificacionesRequeridas().find(d => d.campo === campo)?.idDom;
    if (idDom && valor && this.revErroresCampos()[idDom]) {
      this.revErroresCampos.update(err => {
        const copy = { ...err };
        delete copy[idDom];
        return copy;
      });
    }
  }

  puedeEditarDetalle(cab: ReciboHistoricoResumen): boolean {
    if (cab.estado === 'ANULADO' || (cab.regularizacion_tarjetas && !this.regularizacionHabilitada())) return false;
    if (this.auth.esAdmin()) return true;
    const uid = this.auth.perfil()?.id;
    return this.auth.esCaja() && cab.digitado_por === uid && ['BORRADOR', 'REGISTRADO_PENDIENTE', 'OBSERVADO'].includes(cab.estado);
  }

  iniciarEdicionDetalle(): void {
    const det = this.detalleActual();
    if (!det) return;
    this.modalError.set(null);
    const activar = !this.modoEdicionDetalle();
    this.modoEdicionDetalle.set(activar);
    if (activar) {
      this.edFecha.set(det.cabecera.fecha_recibo);
      this.edPuestoId.set(det.cabecera.puesto_id ?? null);
      this.edFuente.set(det.cabecera.fuente_documento);
      this.edLineas.set(det.detalle.map(d => ({ ...d })));
      this.edMotivo.set('');
      this.edRegularizacion.set(det.cabecera.regularizacion_tarjetas ?? this.regularizacionVacia());
      this.edObservacion.set(det.cabecera.observacion ?? '');
      this.edExcepcion.set(det.cabecera.excepcion_fecha ?? false);
      this.edExcepcionMotivo.set(det.cabecera.excepcion_motivo ?? '');
    }
  }

  actualizarEdLinea<K extends keyof LineaReciboHistorico>(idx: number, campo: K, valor: LineaReciboHistorico[K]): void {
    this.edLineas.update(arr => arr.map((l, i) => (i === idx ? { ...l, [campo]: valor } : l)));
  }

  async guardarEdicionDetalle(): Promise<void> {
    const det = this.detalleActual();
    if (!det || this.guardando()) return;
    this.modalError.set(null);
    this.modalMensajeOk.set(null);
    this.guardando.set(true);
    try {
      const cab = det.cabecera;
      const res = cab.regularizacion_tarjetas ? await this.svc.guardarRegularizacion({
        ...this.edRegularizacion(),
        talonario_id: cab.talonario_id,
        numero_fisico: cab.numero_fisico,
        fecha_recibo: this.edFecha(),
        fuente_documento: this.edFuente(),
        observacion: this.edObservacion() || null,
        excepcion_fecha: this.edExcepcion(),
        excepcion_motivo: this.edExcepcionMotivo() || null,
      }, { id: cab.id, version: cab.updated_at, motivo: this.edMotivo() }) : await this.svc.editarRecibo({
        recibo_id: cab.id,
        fecha_recibo: this.edFecha(),
        tipo_pagador: cab.tipo_pagador,
        socio_id: cab.socio_id,
        inquilino_id: cab.inquilino_id,
        tercero_nombre: cab.tercero_nombre ?? null,
        tercero_documento: null,
        puesto_id: this.edPuestoId(),
        lineas: this.edLineas(),
        fuente_documento: this.edFuente(),
        archivo_caja_fecha: this.edFecha(),
        observacion: cab.observacion,
        motivo: this.edMotivo(),
        expected_updated_at: cab.updated_at,
      });
      this.modoEdicionDetalle.set(false);
      const okMsg = `Recibo #${cab.id} actualizado a v${res.version_actual}${res.requiere_nueva_revision ? ' (devuelto a Pendiente de revisión para nueva validación)' : ''}.`;
      this.modalMensajeOk.set(okMsg);
      this.mensajeOk.set(okMsg);
      await this.abrirDetalle(cab.id, true);
      await this.buscarRecibos(false);
    } catch (e) {
      this.modalError.set(e instanceof Error ? e.message : 'Error guardando edición.');
    } finally {
      this.guardando.set(false);
    }
  }

  async buscarCandidatosRevision(cab: ReciboHistoricoResumen): Promise<void> {
    const seq = ++this.candidatosSeq;
    const reciboId = cab.id;
    this.modalError.set(null);
    this.revBuscandoCandidatos.set(true);
    try {
      const res = await this.svc.buscarCandidatosErp({
        talonario_id: cab.talonario_id,
        numero_fisico: cab.numero_fisico,
        fecha_recibo: cab.fecha_recibo,
        tipo_pagador: cab.tipo_pagador,
        persona_id: cab.tipo_pagador === 'socio' ? cab.socio_id : cab.inquilino_id,
        puesto_id: cab.puesto_id ?? null,
        monto_total: cab.total_general,
        referencia_bancaria: null,
      });
      if (seq !== this.candidatosSeq || this.detalleActual()?.cabecera.id !== reciboId) return;
      this.revCandidatos.set(res.candidatos_erp);
      this.revBusquedaErpEjecutada.set(true);
    } catch (e) {
      if (seq !== this.candidatosSeq || this.detalleActual()?.cabecera.id !== reciboId) return;
      this.modalError.set(e instanceof Error ? e.message : 'Error buscando candidatos ERP.');
    } finally {
      if (seq === this.candidatosSeq) {
        this.revBuscandoCandidatos.set(false);
      }
    }
  }

  seleccionarCandidatoRevision(c: CandidatoErpItem): void {
    if (this.revEnvioBloqueado() || c.anulado || c.ya_vinculado) return;
    this.aplicarOpcionInterna('CONCILIAR_ERP');
    this.revCandidatoSeleccionado.set(c);
    this.revPagoErpId.set(c.pago_id);
    this.revPagoErpManualInput.set('');
    this.revErroresCampos.update(err => {
      const copy = { ...err };
      delete copy['rev-candidatos-erp'];
      return copy;
    });
    this.modalError.set(null);
  }

  actualizarPagoErpManual(valorRaw: string): void {
    if (this.revEnvioBloqueado()) return;
    this.revPagoErpManualInput.set(valorRaw);
    const trimmed = valorRaw.trim();
    if (!trimmed) {
      this.revCandidatoSeleccionado.set(null);
      this.revPagoErpId.set(null);
      return;
    }
    const parsed = Number(trimmed);
    if (Number.isInteger(parsed) && parsed > 0) {
      this.revCandidatoSeleccionado.set(null);
      this.revPagoErpId.set(parsed);
      this.revErroresCampos.update(err => {
        const copy = { ...err };
        delete copy['rev-candidatos-erp'];
        return copy;
      });
      this.modalError.set(null);
    } else {
      this.revCandidatoSeleccionado.set(null);
      this.revPagoErpId.set(null);
    }
  }

  quitarCandidatoRevision(): void {
    if (this.revEnvioBloqueado()) return;
    this.revCandidatoSeleccionado.set(null);
    this.revPagoErpId.set(null);
    this.revPagoErpManualInput.set('');
  }

  async aplicarRevision(continuarSiguiente = false): Promise<void> {
    const det = this.detalleActual();
    if (!det || this.revEnvioBloqueado()) return;

    this.modalError.set(null);
    this.modalMensajeOk.set(null);
    this.revMensajeEstado.set(null);

    const generado = this.evidenciaYMotivoGenerados();
    const validacion = validarRevisionFrontend({
      esAdmin: this.auth.esAdmin(),
      cabecera: det.cabecera,
      opcion: this.revOpcion(),
      verificaciones: this.revVerificaciones(),
      pagoErpId: this.revPagoErpId(),
      candidatoErp: this.revCandidatoSeleccionado(),
      observacionesAdicionales: this.revObservacionesAdicionales(),
      evidenciaGenerada: generado.evidencia,
      motivoGenerado: generado.motivo,
      bloquearOpcionesOcultas: true,
    });

    if (!validacion.valido) {
      this.revErroresCampos.set(validacion.erroresPorCampo);
      this.revEstadoEnvio.set('rechazado');
      this.modalError.set(validacion.mensajeResumen ?? 'Complete las verificaciones y datos requeridos.');
      if (validacion.primerCampoInvalido) {
        this.enfocarElemento(validacion.primerCampoInvalido);
      }
      return;
    }

    const cfg = obtenerConfigOpcionRevision(this.revOpcion());
    const pagoErpVinculadoId = this.revOpcion() === 'CONCILIAR_ERP' ? this.revPagoErpId() : null;
    const saldoInicialCubierto = cfg.saldoInicialCubierto;
    const esReg = Boolean(det.cabecera.regularizacion_tarjetas);
    const evidenciaPayload = esReg ? null : (generado.evidencia || null);
    const reciboIdActual = det.cabecera.id;
    const seqDetalleAlEnviar = this.detalleSeq;

    this.revErroresCampos.set({});
    this.revEvidencia.set(generado.evidencia ?? '');
    this.revMotivo.set(generado.motivo);
    this.revSnapshotPrevio = {
      reciboId: reciboIdActual,
      versionActual: det.cabecera.version_actual,
      updatedAt: det.cabecera.updated_at,
      estado: det.cabecera.estado,
      pagoErpVinculadoId: det.cabecera.pago_erp_vinculado_id,
      saldoInicialCubierto: Boolean(det.cabecera.saldo_inicial_cubierto),
    };
    this.revPayloadEsperado = {
      reciboId: reciboIdActual,
      nuevoEstado: cfg.estadoTecnico,
      pagoErpVinculadoId,
      saldoInicialCubierto,
      motivo: generado.motivo,
      evidencia: evidenciaPayload,
      actorNombre: this.auth.perfil()?.nombres ?? null,
    };

    this.revEstadoEnvio.set('procesando');
    this.revOrigenConfirmacion.set(null);
    try {
      const res = await this.svc.revisarEstado({
        recibo_id: reciboIdActual,
        nuevo_estado: cfg.estadoTecnico,
        motivo: generado.motivo,
        pago_erp_vinculado_id: pagoErpVinculadoId,
        saldo_inicial_cubierto: saldoInicialCubierto,
        evidencia_conciliacion: evidenciaPayload,
        expected_updated_at: det.cabecera.updated_at,
      });
      if (seqDetalleAlEnviar !== this.detalleSeq) return;

      limpiarMarcaInciertaLocal(reciboIdActual);
      this.revEstadoEnvio.set('confirmado');
      this.revOrigenConfirmacion.set('rpc_directo');
      const okMsg = `Revisión confirmada por servidor (RPC directo): ${det.cabecera.serie_fisica}-${det.cabecera.numero_fisico} → ${obtenerEtiquetaEstado(res.estado, { saldoInicialCubierto, pagoErpVinculadoId })} (v${res.version_actual}).`;
      this.mensajeOk.set(okMsg);
      this.modalMensajeOk.set(okMsg);

      await this.buscarRecibos(false);
      if (seqDetalleAlEnviar !== this.detalleSeq) return;

      if (continuarSiguiente) {
        const siguienteId = buscarSiguientePendienteId(this.listaRecibos(), reciboIdActual);
        if (siguienteId !== null) {
          await this.abrirDetalle(siguienteId, true);
          this.modalMensajeOk.set(`${okMsg} Continuando con el siguiente recibo pendiente.`);
          return;
        }
        await this.abrirDetalle(reciboIdActual, true);
        this.modalMensajeOk.set(`${okMsg} No quedan más recibos pendientes en esta página.`);
        return;
      }
      await this.abrirDetalle(reciboIdActual, true);
      this.revEstadoEnvio.set('confirmado');
      this.revOrigenConfirmacion.set('rpc_directo');
    } catch (e) {
      if (seqDetalleAlEnviar !== this.detalleSeq) return;
      const msg = e instanceof Error ? e.message : 'Error aplicando revisión.';
      if (esErrorDeRedOCierreIncertidumbre(msg)) {
        this.revEstadoEnvio.set('incierto');
        this.revMensajeEstado.set(
          'Se perdió la respuesta del servidor. Verifique el resultado nuevamente o salga sin reenviar (la operación podría haberse registrado).',
        );
        this.modalError.set(null);
      } else {
        this.revEstadoEnvio.set('rechazado');
        this.modalError.set(msg);
      }
    }
  }

  async verificarEstadoPersistidoRevision(): Promise<void> {
    const det = this.detalleActual();
    const previo = this.revSnapshotPrevio;
    const esperado = this.revPayloadEsperado;
    if (!det || !previo || !esperado || this.verificandoPersistencia()) return;

    const seq = ++this.persistenciaSeq;
    const reciboId = previo.reciboId;
    this.verificandoPersistencia.set(true);
    this.modalError.set(null);
    try {
      const actual = await this.svc.obtenerDetalle(reciboId);
      if (seq !== this.persistenciaSeq || this.detalleActual()?.cabecera.id !== reciboId) return;

      const resultado = evaluarPersistenciaRevision(previo, actual, esperado);
      this.detalleActual.set(actual);
      if (resultado === 'confirmado_verificado') {
        limpiarMarcaInciertaLocal(reciboId);
        this.revEstadoEnvio.set('confirmado');
        this.revOrigenConfirmacion.set('verificacion_posterior');
        this.revMensajeEstado.set(null);
        const okMsg = `Confirmación por verificación posterior: cambio atribuido inequívocamente (${actual.cabecera.serie_fisica}-${actual.cabecera.numero_fisico}, v${actual.cabecera.version_actual}).`;
        this.modalMensajeOk.set(okMsg);
        this.mensajeOk.set(okMsg);
        await this.buscarRecibos(false);
      } else if (resultado === 'conflicto_concurrente') {
        limpiarMarcaInciertaLocal(reciboId);
        this.revEstadoEnvio.set('rechazado');
        this.revOrigenConfirmacion.set(null);
        this.revMensajeEstado.set(null);
        this.modalError.set(
          `Conflicto detectado: el recibo cambió a v${actual.cabecera.version_actual} (${obtenerEtiquetaEstado(actual.cabecera.estado, { saldoInicialCubierto: actual.cabecera.saldo_inicial_cubierto, pagoErpVinculadoId: actual.cabecera.pago_erp_vinculado_id })}) con datos o historial distintos a los enviados. Revise el historial antes de continuar.`,
        );
        await this.buscarRecibos(false);
      } else if (resultado === 'incierto_no_atribuible') {
        this.revEstadoEnvio.set('incierto');
        this.revOrigenConfirmacion.set(null);
        this.revMensajeEstado.set(
          'No es posible atribuir inequívocamente el estado actual a su solicitud. El reenvío permanece bloqueado; verifique nuevamente o salga sin reenviar.',
        );
      } else {
        limpiarMarcaInciertaLocal(reciboId);
        this.revEstadoEnvio.set('inactivo');
        this.revOrigenConfirmacion.set(null);
        this.revMensajeEstado.set(null);
        this.modalError.set(
          'Verificación completada: el cambio NO se registró en el servidor. Sus datos se conservaron; puede intentar confirmar nuevamente.',
        );
      }
    } catch (e) {
      if (seq !== this.persistenciaSeq) return;
      this.modalError.set(
        e instanceof Error
          ? `No se pudo verificar el estado persistido: ${e.message}`
          : 'No se pudo verificar el estado persistido.',
      );
    } finally {
      if (seq === this.persistenciaSeq) {
        this.verificandoPersistencia.set(false);
      }
    }
  }

  etiquetaEstado(cab: ReciboHistoricoResumen): string {
    return obtenerEtiquetaEstado(cab.estado, {
      saldoInicialCubierto: cab.saldo_inicial_cubierto,
      pagoErpVinculadoId: cab.pago_erp_vinculado_id,
    });
  }

  etiquetaEstadoCodigo(codigo: string): string {
    return obtenerEtiquetaEstado(codigo as EstadoReciboHistorico);
  }

  badgeClaseEstado(cab: ReciboHistoricoResumen): string {
    return obtenerBadgeClaseEstado(cab.estado, cab.saldo_inicial_cubierto);
  }

  asTextareaValue(ev: Event): string {
    return (ev.target as HTMLTextAreaElement).value;
  }

  private enfocarElemento(idDom: string): void {
    setTimeout(() => {
      const el = typeof document !== 'undefined' ? document.getElementById(idDom) : null;
      if (el && typeof el.focus === 'function') {
        el.focus();
      }
    }, 0);
  }

  async cargarPanelAvance(): Promise<void> {
    const seq = ++this.panelSeq;
    this.errorGlobal.set(null);
    try {
      const anio = this.panelAnio() || 2026;
      const mes = this.panelMesMeta();
      const { desde, hasta } = calcularRangoFechasMes(anio, mes);
      const p = await this.svc.obtenerPanelAvance({
        fecha_desde: this.panelModoFecha() === 'original' ? desde : null,
        fecha_hasta: this.panelModoFecha() === 'original' ? hasta : null,
        modo_fecha: this.panelModoFecha(),
        talonario_id: this.panelTalonarioId(),
        tipo_pagador: this.panelTipoPagador() || null,
        anio_meta: anio,
        mes_meta: mes,
      });
      if (seq !== this.panelSeq) return;
      this.panel.set(p);
    } catch (e) {
      if (seq !== this.panelSeq) return;
      this.errorGlobal.set(e instanceof Error ? e.message : 'Error cargando panel de avance.');
    }
  }

  nombreMes(num: number): string {
    return MESES_AUDITORIA.find(m => m.numero === num)?.nombre ?? `Mes ${num}`;
  }

  etiquetaTipo(tipo: string): string {
    return etiquetaTipoTalonario(tipo);
  }

  nombreAmigableTalonario(t: TalonarioHistorico): string {
    return formatearNombreTalonarioAmigable(t);
  }

  rangoFormateadoTalonario(t: TalonarioHistorico): string | null {
    return formatearRangoFolios(t.rango_desde, t.rango_hasta);
  }

  abrirModalNuevoTalonario(): void {
    this.cancelarEdicionTalonario();
    this.talonarioErrorModal.set(null);
    this.talAvanzadaAbierta.set(false);
    this.talMes.set(this.panelMesMeta() ?? 1);
    this.talAnio.set(this.panelAnio() || 2026);
    this.nuevoTalTipo.set('socio');
    this.nuevoTalAmbito.set(derivarAmbitoInterno(this.talAnio()));
    this.modalTalonarioAbierto.set(true);
  }

  cerrarModalTalonario(): void {
    if (this.guardandoTalonario()) return;
    this.modalTalonarioAbierto.set(false);
    this.talonarioErrorModal.set(null);
  }

  cambiarTipoTalonarioModal(tipo: string): void {
    this.nuevoTalTipo.set(tipo);
    if (this.editandoTalonarioId() === null) {
      // En creación, si el usuario no escribió un código/serie personalizados, quedan vacíos para derivarse en vivo
      this.nuevoTalSerie.set('');
      this.nuevoTalCodigo.set('');
    }
  }

  editarTalonario(t: TalonarioHistorico): void {
    this.editandoTalonarioId.set(t.id);
    this.talonarioErrorModal.set(null);
    this.talAvanzadaAbierta.set(false);
    const mesInferido = inferirMesDeTalonario(t) ?? 1;
    const anioNum = /^\d{4}$/.test(t.ambito_numeracion) ? Number(t.ambito_numeracion) : 2026;
    this.talMes.set(mesInferido);
    this.talAnio.set(anioNum);
    this.talDesdeTexto.set(t.rango_desde !== null ? formatearNumeroFolio(t.rango_desde) : '');
    this.talHastaTexto.set(t.rango_hasta !== null ? formatearNumeroFolio(t.rango_hasta) : '');
    // UX-002.10: Conservar exactamente los identificadores y fechas almacenados
    this.nuevoTalCodigo.set(t.codigo_talonario);
    this.nuevoTalSerie.set(t.serie);
    this.nuevoTalAmbito.set(t.ambito_numeracion);
    this.nuevoTalTipo.set(t.tipo_pagador_objetivo);
    this.nuevoTalInicio.set(t.fecha_inicio_habilitada);
    this.nuevoTalCorte.set(t.fecha_corte_real ?? '');
    this.nuevoTalDesde.set(t.rango_desde);
    this.nuevoTalHasta.set(t.rango_hasta);
    this.nuevoTalActivo.set(t.activo);
    this.nuevoTalObservacion.set(t.observacion ?? '');
    this.nuevoTalOperadorId.set(t.operador_asignado_id ?? null);
    this.modalTalonarioAbierto.set(true);
  }

  cancelarEdicionTalonario(): void {
    this.editandoTalonarioId.set(null);
    this.talonarioErrorModal.set(null);
    this.talAvanzadaAbierta.set(false);
    this.talMes.set(1);
    this.talAnio.set(2026);
    this.talDesdeTexto.set('');
    this.talHastaTexto.set('');
    this.nuevoTalCodigo.set('');
    this.nuevoTalSerie.set('');
    this.nuevoTalAmbito.set('2026');
    this.nuevoTalTipo.set('socio');
    this.nuevoTalInicio.set('2026-01-01');
    this.nuevoTalCorte.set('');
    this.nuevoTalDesde.set(null);
    this.nuevoTalHasta.set(null);
    this.nuevoTalActivo.set(true);
    this.nuevoTalObservacion.set('');
    this.nuevoTalOperadorId.set(null);
  }

  async crearTalonario(): Promise<void> {
    if (this.guardandoTalonario()) return;
    this.errorGlobal.set(null);
    this.talonarioErrorModal.set(null);

    const resumen = this.resumenTalonarioModal();
    const codigoFinal = this.editandoTalonarioId() !== null
      ? (this.nuevoTalCodigo().trim().toUpperCase() || resumen.codigoSugerido)
      : (this.nuevoTalCodigo().trim().toUpperCase() || resumen.codigoSugerido);
    const serieFinal = this.editandoTalonarioId() !== null
      ? (this.nuevoTalSerie().trim().toUpperCase() || derivarSerieInterna(this.nuevoTalTipo()))
      : derivarSerieInterna(this.nuevoTalTipo());
    const ambitoFinal = this.editandoTalonarioId() !== null
      ? (this.nuevoTalAmbito().trim().toUpperCase() || derivarAmbitoInterno(this.talAnio()))
      : (this.nuevoTalAmbito().trim().toUpperCase() || derivarAmbitoInterno(this.talAnio()));

    const validacion = validarFormularioTalonario({
      editandoId: this.editandoTalonarioId(),
      mes: this.talMes(),
      anio: this.talAnio(),
      tipo: this.nuevoTalTipo(),
      folioDesdeTexto: this.talDesdeTexto(),
      folioHastaTexto: this.talHastaTexto(),
      codigoTalonario: codigoFinal,
      serie: serieFinal,
      ambito: ambitoFinal,
      fechaInicio: this.nuevoTalInicio() || '2026-01-01',
      fechaCorte: this.nuevoTalCorte() || '',
      activo: this.nuevoTalActivo(),
      talonariosExistentes: this.talonarios(),
    });
    if (!validacion.valido) {
      this.talonarioErrorModal.set(validacion.primerMensajeError ?? 'Verifique los datos del talonario.');
      return;
    }

    const desdeNorm = normalizarFolioInput(this.talDesdeTexto());
    const hastaNorm = normalizarFolioInput(this.talHastaTexto());
    const editando = this.editandoTalonarioId() !== null;

    this.guardandoTalonario.set(true);
    try {
      await this.svc.guardarTalonario({
        id: this.editandoTalonarioId() ?? undefined,
        codigo_talonario: codigoFinal,
        serie: serieFinal,
        ambito_numeracion: ambitoFinal,
        tipo_pagador_objetivo: this.nuevoTalTipo() || 'mixto',
        fecha_inicio_habilitada: this.nuevoTalInicio() || '2026-01-01',
        fecha_corte_real: this.nuevoTalCorte() || null,
        rango_desde: desdeNorm.numero,
        rango_hasta: hastaNorm.numero,
        operador_asignado_id: this.nuevoTalOperadorId(),
        activo: this.nuevoTalActivo(),
        observacion: this.nuevoTalObservacion() || null,
      });
      this.talonarios.set(await this.svc.listarTalonarios());
      this.mensajeOk.set(editando ? `Talonario ${codigoFinal} actualizado.` : `Talonario ${codigoFinal} creado.`);
      this.modalTalonarioAbierto.set(false);
      this.cancelarEdicionTalonario();
      await this.cargarPanelAvance();
    } catch (e) {
      this.talonarioErrorModal.set(e instanceof Error ? e.message : 'Error guardando talonario.');
    } finally {
      this.guardandoTalonario.set(false);
    }
  }

  abrirModalMeta(): void {
    this.metaErrorModal.set(null);
    this.modalMetaAbierto.set(true);
  }

  cerrarModalMeta(): void {
    if (this.guardandoMeta()) return;
    this.modalMetaAbierto.set(false);
    this.metaErrorModal.set(null);
  }

  async guardarMeta(): Promise<void> {
    if (this.guardandoMeta()) return;
    this.errorGlobal.set(null);
    this.metaErrorModal.set(null);
    if (!Number.isInteger(this.metaCantidad()) || this.metaCantidad() <= 0) {
      this.metaErrorModal.set('Ingrese una cantidad esperada entera positiva.');
      return;
    }
    if (this.metaFuente().trim().length < 3) {
      this.metaErrorModal.set('Indique la fuente de confirmación (mínimo 3 caracteres).');
      return;
    }
    this.guardandoMeta.set(true);
    try {
      await this.svc.guardarMetaAvance({
        anio: this.panelAnio() || 2026,
        mes: this.panelMesMeta(),
        talonario_id: this.panelTalonarioId(),
        cantidad_esperada: this.metaCantidad(),
        monto_cierre_referencia: this.metaCierre(),
        fuente_confirmacion: this.metaFuente().trim(),
        observacion: null,
      });
      await this.cargarPanelAvance();
      this.mensajeOk.set('Meta de avance confirmada.');
      this.modalMetaAbierto.set(false);
    } catch (e) {
      this.metaErrorModal.set(e instanceof Error ? e.message : 'Error guardando meta.');
    } finally {
      this.guardandoMeta.set(false);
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
    XLSX.writeFile(this.crearLibroReporte(rep), `Reporte_Historico_${rep.desde}_${rep.hasta}.xlsx`);
  }

  crearLibroReporte(rep: ReporteIngresosHistoricosResponse): XLSX.WorkBook {
    const wb = XLSX.utils.book_new();
    const resumen = [
      {
        alcance: rep.alcance,
        desde: rep.desde,
        hasta: rep.hasta,
        digital_erp: rep.digital_erp?.total ?? null,
        historico_reconocido_faltante: rep.historico_reconocido_faltante.total,
        conciliado_sin_duplicar: rep.historico_conciliado_sin_duplicar.total,
        provisional_pendiente: rep.historico_provisional_pendiente.total,
        consolidado_verificado: rep.consolidado_verificado,
        monto_cierre_referencia: rep.monto_cierre_referencia,
        diferencia_vs_cierre: rep.diferencia_vs_cierre,
      },
    ];
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(resumen), 'Resumen_Alcance');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rep.por_fecha), 'Consolidado_Por_Fecha');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rep.por_concepto), 'Historico_Por_Concepto');
    if (rep.regularizaciones_tarjetas?.length) {
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rep.regularizaciones_tarjetas.map(fila => ({
        ...fila, naturaleza: 'Regularización documental de tarjetas',
        metodo_pago: fila.metodo_pago ?? 'Sin determinar',
      }))), 'Regularizaciones_Tarjetas');
    }
    return wb;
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

  asChecked(ev: Event): boolean {
    return (ev.target as HTMLInputElement).checked;
  }

  private regularizacionVacia(): RegularizacionTarjetas {
    return { periodo: '', descripcion: '', importe_documental: null, metodo_pago: null, evidencia: null };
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

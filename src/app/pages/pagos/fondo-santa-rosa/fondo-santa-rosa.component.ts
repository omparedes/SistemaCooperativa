import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ExcelExportService } from '../../../core/services/excel-export.service';
import {
  AccesoFondo, EntidadFondo, EventoFondo, FilaFondo, FondoSantaRosaService,
  MonedaFondo, PanelFondo, ResumenFondo, SolicitudFondoIncierta,
} from './fondo-santa-rosa.service';

type Vista = 'resumen' | 'donaciones' | 'recuentos' | 'egresos' | 'historial' | 'diferencias' | 'reportes';
type Operacion = 'apertura' | 'donacion' | 'consolidado' | 'recuento' | 'egreso' | 'vincular' | 'confirmar' | 'anular' | 'compensacion';
interface Formulario {
  accion: Operacion;
  custodia?: number;
  origen?: number;
  efectiva?: string;
  desde?: string;
  referencia?: string;
  concepto?: string;
  importe?: string;
  contado?: string;
  nuevo?: string;
  observaciones?: string;
  beneficiario?: string;
  evidencia?: string;
  recuento?: number;
  original?: number;
  id?: number;
  fuente?: string;
  externo?: number;
}
interface Solicitud {
  accion: Operacion;
  datos: object;
  clave: string;
}

@Component({
  selector: 'app-fondo-santa-rosa',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './fondo-santa-rosa.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
})
export class FondoSantaRosaComponent implements OnInit {
  private readonly servicio = inject(FondoSantaRosaService);
  private readonly excel = inject(ExcelExportService);
  readonly vistas: { id: Vista; nombre: string }[] = [
    { id: 'resumen', nombre: 'Resumen' }, { id: 'donaciones', nombre: 'Donaciones y recaudaciones' },
    { id: 'recuentos', nombre: 'Recuentos periódicos' }, { id: 'egresos', nombre: 'Egresos' },
    { id: 'historial', nombre: 'Historial y custodia' }, { id: 'diferencias', nombre: 'Diferencias y auditoría' },
    { id: 'reportes', nombre: 'Reportes' },
  ];
  readonly operaciones: Record<Operacion, string> = {
    apertura: 'Preparar apertura', donacion: 'Preparar donación individual', consolidado: 'Preparar recaudación consolidada',
    recuento: 'Registrar recuento físico', egreso: 'Preparar egreso', vincular: 'Vincular referencia',
    confirmar: 'Confirmar solicitud', anular: 'Anular solicitud', compensacion: 'Preparar compensación',
  };
  readonly periodos = { week: 'Semanal', month: 'Mensual', year: 'Anual' };
  readonly vista = signal<Vista>('resumen');
  readonly acceso = signal<AccesoFondo | null>(null);
  readonly panel = signal<PanelFondo | null>(null);
  readonly movimientos = signal<FilaFondo[]>([]);
  readonly recuentos = signal<FilaFondo[]>([]);
  readonly referencias = signal<FilaFondo[]>([]);
  readonly auditoria = signal<EventoFondo[]>([]);
  readonly reporte = signal<ResumenFondo[]>([]);
  readonly ocupado = signal(false);
  readonly error = signal<string | null>(null);
  readonly aviso = signal<string | null>(null);
  readonly incierta = signal<Solicitud | null>(null);
  readonly puedeRegistrar = computed(() => this.acceso()?.habilitado && this.acceso()?.registrar);
  readonly puedeAprobar = computed(() => this.acceso()?.habilitado && this.acceso()?.aprobar);
  readonly donaciones = computed(() => this.movimientos().filter(x => x.tipo === 'DONACION' || x.tipo === 'CONSOLIDADO'));
  readonly egresos = computed(() => this.movimientos().filter(x => x.tipo === 'EGRESO'));
  readonly diferencias = computed(() => this.recuentos().filter(x => x.diferencia !== 0));
  readonly dias: Intl.DateTimeFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Lima' });
  desde = this.dias.format(new Date(Date.now() - 30 * 864e5));
  hasta = this.dias.format(new Date());
  moneda: MonedaFondo | '' = '';
  agrupacion: keyof typeof this.periodos = 'week';
  formulario: Formulario | null = null;

  async ngOnInit(): Promise<void> {
    await this.actualizar();
  }

  async actualizar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const acceso = await this.servicio.acceso();
      this.acceso.set(acceso);
      if (!acceso.consultar) throw new Error('El Fondo Santa Rosa requiere permiso de consulta.');
      const filtros = this.filtros();
      const [panel, movimientos, recuentos, referencias, auditoria, reporte] = await Promise.all([
        this.servicio.llamar<PanelFondo>('panel'),
        this.paginar<FilaFondo>('listado', { ...filtros, entidad: 'MOVIMIENTO' }),
        this.paginar<FilaFondo>('listado', { ...filtros, entidad: 'RECUENTO' }),
        this.paginar<FilaFondo>('listado', { ...filtros, entidad: 'REFERENCIA' }),
        this.paginar<EventoFondo>('auditoria', filtros),
        this.servicio.llamar<ResumenFondo[]>('reportes', filtros),
      ]);
      this.panel.set(panel);
      this.movimientos.set(movimientos);
      this.recuentos.set(recuentos);
      this.referencias.set(referencias);
      this.auditoria.set(auditoria);
      this.reporte.set(reporte);
    } catch (err) {
      this.error.set(this.mensaje(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  abrir(accion: Operacion, fila?: FilaFondo): void {
    if (this.incierta()) return;
    const hoy = this.panel()?.fecha_lima ?? this.hasta;
    this.formulario = {
      accion, efectiva: hoy, desde: accion === 'recuento' ? this.desde : undefined,
      id: accion === 'confirmar' || accion === 'anular' ? fila?.id : undefined,
      original: accion === 'compensacion' ? fila?.id : undefined,
      recuento: accion === 'consolidado' && fila?.entidad === 'RECUENTO' ? fila.id : undefined,
    };
  }

  async guardar(f: Formulario): Promise<void> {
    if (this.incierta() || this.ocupado()) return;
    const { accion, ...campos } = f;
    const datos = Object.fromEntries(Object.entries(campos).filter(([_, value]) => value !== '' && value != null));
    await this.enviar({ accion, datos, clave: crypto.randomUUID() });
  }

  async reintentar(): Promise<void> {
    const solicitud = this.incierta();
    if (solicitud && !this.ocupado()) await this.enviar(solicitud);
  }

  private async enviar(solicitud: Solicitud): Promise<void> {
    this.ocupado.set(true);
    this.error.set(null);
    this.aviso.set(null);
    let confirmado = false;
    try {
      const respuesta = await this.servicio.llamar<{ id: number }>(solicitud.accion, solicitud.datos, solicitud.clave);
      this.incierta.set(null);
      this.formulario = null;
      confirmado = true;
      this.aviso.set('Solicitud registrada. Referencia interna ' + respuesta.id + '.');
    } catch (err) {
      if (err instanceof SolicitudFondoIncierta) this.incierta.set(solicitud);
      this.error.set(this.mensaje(err));
    } finally {
      this.ocupado.set(false);
    }
    if (confirmado) await this.actualizar();
  }

  async exportar(): Promise<void> {
    if (this.ocupado()) return;
    this.ocupado.set(true);
    this.error.set(null);
    try {
      const filtros = this.filtros();
      const corte = await this.servicio.llamar<PanelFondo>('panel');
      const sintetico = await this.servicio.llamar<ResumenFondo[]>('reportes', filtros);
      const [mov, rec, ref, audit, saldos] = await Promise.all([
        this.paginar<FilaFondo>('listado', { ...filtros, entidad: 'MOVIMIENTO' }),
        this.paginar<FilaFondo>('listado', { ...filtros, entidad: 'RECUENTO' }),
        this.paginar<FilaFondo>('listado', { ...filtros, entidad: 'REFERENCIA' }),
        this.paginar<EventoFondo>('auditoria', filtros),
        this.servicio.llamar<PanelFondo['saldos']>('saldo_corte', filtros),
      ]);
      const posterior = await this.servicio.llamar<PanelFondo>('panel');
      if (corte.revision !== posterior.revision || corte.fecha_lima !== posterior.fecha_lima) {
        throw new Error('El fondo cambió durante la exportación. Vuelva a generar el Excel.');
      }
      const detalle = (filas: FilaFondo[]) => filas.map(x => ({
        Fecha: x.fecha, Registro: x.registrado_at, Clase: x.tipo, Estado: x.estado, Moneda: x.moneda,
        Custodia: x.custodia, Medio: x.medio, Importe: x.importe, 'Efecto en saldo': x.efecto, Concepto: x.concepto,
        Origen: x.origen, Responsable: x.responsable, Aprobador: x.aprobador, Referencia: x.referencia,
        Beneficiario: x.beneficiario, Evidencia: x.evidencia, Vínculo: x.vinculo,
      }));
      await this.excel.exportar('fondo_santa_rosa_' + filtros.desde + '_' + filtros.hasta, [
        ...(['week','month','year'] as const).map(corte => ({
          nombre: this.periodos[corte], filas: sintetico.filter(x => x.corte === corte).map(x => ({
            Período: x.periodo, Moneda: x.moneda, Aperturas: x.aperturas, Recaudación: x.recaudacion,
            Egresos: x.egresos, Compensaciones: x.compensacion_neta, Recuentos: x.recuentos,
            Diferencias: x.diferencias, Indeterminadas: x.diferencias_indeterminadas, Referencias: x.referencias,
            Pendientes: x.pendientes,
          })),
        })),
        { nombre: 'Saldo al corte', filas: saldos.filter(x => !filtros.moneda || x.moneda === filtros.moneda).map(x => ({
          Moneda: x.moneda, Saldo: x.saldo, 'Aperturas confirmadas': x.confirmadas, 'Custodias configuradas': x.custodias,
        })) },
        { nombre: 'Donaciones y recaudaciones', filas: detalle(mov.filter(x => x.tipo === 'DONACION' || x.tipo === 'CONSOLIDADO')) },
        { nombre: 'Egresos', filas: detalle(mov.filter(x => x.tipo === 'EGRESO')) },
        { nombre: 'Historial', filas: detalle(mov) },
        { nombre: 'Recuentos y diferencias', filas: rec.map(x => ({
          Desde: x.periodo_desde, Hasta: x.fecha, Moneda: x.moneda, Custodia: x.custodia, Anterior: x.anterior,
          Reconocido: x.reconocido, Esperado: x.esperado, Nuevo: x.nuevo, Contado: x.contado, Diferencia: x.diferencia,
          Responsable: x.responsable, Referencia: x.referencia, Evidencia: x.evidencia, Vínculo: x.vinculo,
        })) },
        { nombre: 'Referencias documentales', filas: detalle(ref) },
        { nombre: 'Auditoría', filas: audit.map(x => ({ ...x })) },
      ]);
      this.aviso.set('Excel preparado.');
    } catch (err) {
      this.error.set(this.mensaje(err));
    } finally {
      this.ocupado.set(false);
    }
  }

  private filtros() {
    return { desde: this.desde, hasta: this.hasta, moneda: this.moneda || undefined };
  }

  private async paginar<T extends { id: number }>(accion: string, filtros: object): Promise<T[]> {
    const filas: T[] = [];
    let antes: number | undefined;
    for (let pagina = 0; pagina < 50; pagina++) {
      const lote = await this.servicio.llamar<T[]>(accion, { ...filtros, antes });
      filas.push(...lote.slice(0, 100));
      if (lote.length <= 100) return filas;
      antes = lote[99].id;
    }
    throw new Error('El período supera 5 000 registros por vista. Acote las fechas.');
  }

  private mensaje(err: unknown): string {
    return err instanceof Error ? err.message : 'Error al consultar el Fondo Santa Rosa.';
  }
}

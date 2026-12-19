import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, OnInit, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Arqueo, BovedaService, Contingencia, Escritura, EstadoCaja, Evento, indicadoresCaja, MedioMaterial, Moneda,
  Movimiento, MovimientoBanco, Panel, SolicitudIncierta, TipoContingencia, Ubicacion } from './boveda.service';
import { ErrorEscrituraCaja } from '../../../shared/utils/errores';

const fechaLima = (dias = 0) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima',
  year: 'numeric', month: '2-digit', day: '2-digit' }).format(Date.now() + dias * 86400000);
const PAGINA = 50;
type Vista = 'custodia' | 'movimientos' | 'diferencias';
type Orden = { accion: Escritura; datos: Record<string, unknown>; clave: string };

@Component({
  selector: 'app-boveda',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './boveda.component.html',
  styleUrl: './boveda.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BovedaComponent implements OnInit {
  private readonly servicio = inject(BovedaService);

  readonly panel = signal<Panel | null>(null);
  readonly caja = signal<EstadoCaja[]>([]);
  readonly indicadoresCaja = indicadoresCaja;
  readonly vista = signal<Vista>('custodia');
  readonly ocupado = signal(false);
  readonly error = signal('');
  readonly aviso = signal('');
  readonly incierta = signal<Orden | null>(null);
  readonly permiso = computed(() => this.panel()?.habilitado === true && !this.incierta());
  readonly movimientos = signal<Movimiento[]>([]);
  readonly diferencias = signal<Arqueo[]>([]);
  readonly historial = signal<Evento[]>([]);
  readonly contingencias = signal<Contingencia[]>([]);
  readonly contingenciaPendiente = computed(() => this.contingencias().some(c => !c.confirmada_at && !c.rechazada_at));
  readonly consultado = signal(false);
  readonly siguiente = signal(false);
  readonly diferenciaSiguiente = signal(false);
  readonly seleccionado = signal<Movimiento | null>(null);
  readonly formulario = signal<Escritura | null>(null);
  readonly arqueoSeleccionado = signal<Arqueo | null>(null);
  readonly bancos = signal<MovimientoBanco[]>([]);
  readonly bancoBuscado = signal(false);
  readonly monedas: Moneda[] = ['PEN', 'USD'];
  readonly horaLima = '-0500';

  filtros = { desde: fechaLima(-30), hasta: fechaLima(), origen: '', destino: '', moneda: '', estado: '', responsable: '' };
  entrada = this.nuevaEntrada();
  referenciaBanco = '';
  private reporteActivo = { ...this.filtros };

  ngOnInit(): void { void this.actualizar(); }

  async actualizar(): Promise<void> {
    await this.ejecutar(async () => {
      const panel = await this.servicio.consultar<Panel>('panel');
      this.panel.set(panel);
      this.caja.set([]);
      if (panel.caja_preparada || panel.caja_habilitada) {
        const cajas = await Promise.all(this.monedas.map(moneda => this.servicio.estadoCaja(moneda)));
        this.caja.set(cajas.filter((estado): estado is EstadoCaja => estado !== null));
      }
    });
  }

  async abrir(vista: Vista): Promise<void> {
    this.vista.set(vista);
    this.formulario.set(null);
    this.seleccionado.set(null);
    this.error.set('');
    this.aviso.set('');
    if (vista === 'movimientos') await this.buscar();
    if (vista === 'diferencias') await this.buscarDiferencias();
  }

  nuevo(accion: Escritura, moneda: Moneda = 'PEN'): void {
    this.formulario.set(accion);
    this.entrada = { ...this.nuevaEntrada(), moneda };
    this.referenciaBanco = '';
    this.bancos.set([]);
    this.bancoBuscado.set(false);
    this.error.set('');
    this.aviso.set('');
  }

  async buscar(mas = false): Promise<void> {
    if (!mas) {
      this.reporteActivo = { ...this.filtros };
      this.consultado.set(false);
      this.seleccionado.set(null);
      this.formulario.set(null);
    }
    await this.ejecutar(async () => {
      const filas = this.movimientos();
      const antes_de = mas ? filas.at(-1)?.id : null;
      const pagina = await this.servicio.consultar<Movimiento[]>('movimientos', { ...this.reporteActivo, antes_de });
      this.movimientos.set([...(mas ? filas : []), ...pagina.slice(0, PAGINA)]);
      this.siguiente.set(pagina.length > PAGINA);
      this.consultado.set(true);
    });
  }

  async buscarDiferencias(mas = false): Promise<void> {
    await this.ejecutar(async () => {
      const filas = this.diferencias();
      const antes_de = mas ? filas.at(-1)?.id : null;
      const pagina = await this.servicio.consultar<Arqueo[]>('diferencias', { antes_de });
      this.diferencias.set([...(mas ? filas : []), ...pagina.slice(0, 25)]);
      this.diferenciaSiguiente.set(pagina.length > 25);
    });
  }

  async abrirMovimiento(mov: Movimiento): Promise<void> {
    this.seleccionado.set(mov);
    this.historial.set([]);
    this.contingencias.set([]);
    this.formulario.set(null);
    await this.ejecutar(async () => {
      this.historial.set(await this.servicio.consultar<Evento[]>('historial', { id: mov.id }));
      if (this.panel()?.caja_fase) {
        this.contingencias.set(await this.servicio.consultar<Contingencia[]>('contingencias', { id: mov.id }));
      }
    });
  }

  operarMovimiento(accion: 'recibir' | 'reversar', mov: Movimiento): void {
    this.nuevo(accion, mov.moneda);
    this.entrada.cuenta_id = mov.cuenta_id;
    this.entrada.trayecto = accion === 'recibir' ? `${mov.origen}:${mov.destino}` : `${mov.destino}:${mov.origen}`;
    this.entrada.importe = mov.importe;
  }

  abrirJustificacion(arqueo: Arqueo): void {
    this.arqueoSeleccionado.set(arqueo);
    this.nuevo('justificar', arqueo.moneda);
  }

  necesitaBanco(accion: Escritura): boolean {
    const [origen, destino] = this.entrada.trayecto.split(':');
    return (accion === 'recibir' && destino === 'BANCO')
      || ((accion === 'entregar' || accion === 'reversar') && origen === 'BANCO');
  }

  permiteTrasladoCaja(moneda: Moneda): boolean {
    return this.caja().some(c => c.moneda === moneda && c.traslados_autorizados && c.disponible !== null);
  }

  permiteRecibir(movimiento: Movimiento): boolean {
    if (this.contingenciaPendiente()) return false;
    if (movimiento.origen !== 'CAJA' && movimiento.destino !== 'CAJA') return true;
    const recepcion = this.panel()?.caja_recepcion_habilitada ?? this.panel()?.caja_habilitada;
    if (!recepcion) return false;
    return movimiento.destino !== 'CAJA' || this.caja().some(c => c.moneda === movimiento.moneda &&
      c.apertura_confirmada && c.disponible !== null);
  }

  prepararContingencia(contingencia?: Contingencia, rechazar = false): void {
    const accion = !contingencia ? 'solicitar_contingencia'
      : rechazar ? 'rechazar_contingencia' : 'confirmar_contingencia';
    this.nuevo(accion, this.seleccionado()?.moneda);
    this.entrada.idRegistro = contingencia?.id ?? null;
    if (!contingencia && this.receptoresContingencia().length === 0) this.entrada.tipoContingencia = 'DEVOLVER_ORIGEN';
  }

  receptoresContingencia(): Panel['custodios'] {
    const movimiento = this.seleccionado();
    return this.panel()?.custodios.filter(c => c.id !== movimiento?.receptor && c.id !== movimiento?.responsable) ?? [];
  }

  cambiarTrayecto(trayecto: string): void {
    this.entrada.trayecto = trayecto;
    this.entrada.cuenta_id = null;
    this.limpiarBanco();
  }

  limpiarBanco(): void {
    this.bancos.set([]);
    this.bancoBuscado.set(false);
    this.entrada.banco_movimiento_id = null;
  }

  async buscarBanco(): Promise<void> {
    this.limpiarBanco();
    await this.ejecutar(async () => {
      this.bancos.set(await this.servicio.consultar<MovimientoBanco[]>('buscar_banco',
        { cuenta_id: this.entrada.cuenta_id, evidencia: this.referenciaBanco }));
      this.bancoBuscado.set(true);
    });
  }

  compatible(banco: MovimientoBanco, accion: Escritura): boolean {
    return !banco.cotejado && banco.monto === this.entrada.importe
      && banco.tipo === (accion === 'recibir' ? 'Ingreso' : 'Egreso');
  }

  async guardar(accion: Escritura): Promise<void> {
    if (!this.permiso() || this.ocupado()) return;
    const e = this.entrada;
    const datos: Record<string, unknown> = {
      moneda: e.moneda, importe: e.importe, evidencia: e.evidencia.trim(), motivo: e.motivo.trim(),
      observacion: e.observacion.trim(), receptor: e.receptor || null, cuenta_id: e.cuenta_id,
      banco_movimiento_id: this.necesitaBanco(accion) ? e.banco_movimiento_id : null,
    };
    if (accion === 'entregar') {
      [datos['origen'], datos['destino']] = e.trayecto.split(':');
    }
    const movimiento = this.seleccionado();
    const permisoCaja = accion === 'recibir' && movimiento ? this.permiteRecibir(movimiento) : this.permiteTrasladoCaja(e.moneda);
    if (e.trayecto.includes('CAJA') && ['entregar', 'recibir', 'reversar'].includes(accion) && !permisoCaja) {
      this.error.set('Confirme el disponible de Caja y la autorización del trayecto.');
      return;
    }
    if (accion === 'confirmar_apertura') datos['esperado_anterior'] = e.esperado_anterior;
    if (accion === 'clasificar_gasto' || accion === 'clasificar_abono') {
      datos['id'] = e.idRegistro;
      datos['medio_pago'] = e.medioMaterial;
      datos['banco_movimiento_id'] = e.idBanco;
    }
    if (accion === 'recibir' || accion === 'reversar') datos['id'] = this.seleccionado()?.id;
    if (accion === 'justificar') datos['id'] = this.arqueoSeleccionado()?.id;
    if (accion === 'solicitar_contingencia') {
      datos['id'] = movimiento?.id;
      datos['tipo'] = e.tipoContingencia;
      datos['receptor'] = e.tipoContingencia === 'REASIGNAR' ? e.receptor : null;
    }
    if (accion === 'confirmar_contingencia' || accion === 'rechazar_contingencia') datos['id'] = e.idRegistro;
    if (accion === 'arqueo' && e.denominaciones.trim()) {
      try {
        const mapa: Record<string, number> = {};
        for (const campo of e.denominaciones.trim().split(/[,\n]/)) {
          const partes = /^(\d{1,4}(?:\.\d{1,2})?)\s*:\s*(\d{1,7})$/.exec(campo.trim());
          if (!partes) throw new Error();
          const unidad = Number(partes[1]).toString();
          if (Object.hasOwn(mapa, unidad)) throw new Error();
          mapa[unidad] = Number(partes[2]);
        }
        datos['denominaciones'] = mapa;
      } catch {
        this.error.set('Use una denominación y cantidad por entrada. Ejemplo 100:5, 20:2.');
        return;
      }
    }
    await this.enviar({ accion, datos, clave: crypto.randomUUID() });
  }

  async reintentar(orden: Orden): Promise<void> { await this.enviar(orden); }

  async exportar(): Promise<void> {
    const filtros = { ...this.filtros };
    await this.ejecutar(async () => {
      const limite = 500;
      const filas: Movimiento[] = [];
      let cursor: number | null = null;
      for (;;) {
        const pagina: Movimiento[] = await this.servicio.consultar('movimientos', { ...filtros, antes_de: cursor });
        filas.push(...pagina.slice(0, PAGINA));
        if (filas.length > limite || (filas.length === limite && pagina.length > PAGINA)) {
          throw new Error('El período supera los 500 movimientos. Acote los filtros para exportar.');
        }
        if (pagina.length <= PAGINA) break;
        cursor = filas.at(-1)!.id;
      }
      if (!filas.length) throw new Error('No hay movimientos para exportar con esos filtros.');
      const xlsx = await import('xlsx');
      const libro = xlsx.utils.book_new();
      for (const moneda of this.monedas) {
        const datos = filas.filter(f => f.moneda === moneda).map(f => ({
          'Identificador interno': this.codigo(f.id), Fecha: f.fecha, 'Registro Lima': this.enLima(f.registrado_at),
          Origen: this.ubicacion(f.origen), Destino: this.ubicacion(f.destino), Moneda: moneda, Importe: f.importe,
          Estado: this.etiquetaEstado(f.estado), Responsable: f.nombre_responsable ?? f.responsable,
          Receptor: f.nombre_receptor ?? f.receptor, Cuenta: f.cuenta, 'Operación bancaria': f.referencia_bancaria,
          'Recepción Lima': f.recibido_at ? this.enLima(f.recibido_at) : '',
          'Compensa a': f.revierte_id ? this.codigo(f.revierte_id) : '',
          Motivo: f.motivo, Evidencia: f.evidencia, Observación: f.observacion,
        }));
        if (datos.length) xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(datos), 'Traslados ' + moneda);
      }
      xlsx.writeFile(libro, 'Boveda_Traslados_Internos.xlsx');
    });
  }

  codigo(id: number): string { return 'BV-' + id.toString().padStart(6, '0'); }
  ubicacion(valor: Ubicacion): string {
    return { BOVEDA: 'Bóveda', BANCO: 'Banco', CAJA: 'Caja' }[valor];
  }
  etiquetaEstado(valor: Movimiento['estado']): string {
    return { RECIBIDO: 'Recibido', EN_TRANSITO: 'En tránsito', DEVUELTO: 'Devuelto' }[valor];
  }

  private enLima(fecha: string): string {
    return new Intl.DateTimeFormat('es-PE', { timeZone: 'America/Lima', dateStyle: 'short', timeStyle: 'short' })
      .format(new Date(fecha));
  }

  private async enviar(orden: Orden): Promise<void> {
    if (this.ocupado()) return;
    let guardado = false;
    const inciertaOriginal = this.incierta();
    const movimiento = this.seleccionado();
    await this.ejecutar(async () => {
      try {
        await this.servicio.consultar(orden.accion, orden.datos, orden.clave);
        this.incierta.set(null);
        guardado = true;
        this.formulario.set(null);
        this.entrada = this.nuevaEntrada();
      } catch (error) {
        const mantener = error instanceof SolicitudIncierta ||
          (inciertaOriginal && error instanceof ErrorEscrituraCaja &&
            (error.tipo === 'concurrencia' || error.codigo === '57014'));
        this.incierta.set(mantener ? orden : null);
        throw error;
      }
    });
    if (!guardado) return;
    await this.actualizar();
    if (this.vista() === 'movimientos') {
      await this.buscar();
      const actualizado = movimiento && this.movimientos().find(m => m.id === movimiento.id);
      if (actualizado && ['solicitar_contingencia', 'confirmar_contingencia', 'rechazar_contingencia'].includes(orden.accion)) {
        await this.abrirMovimiento(actualizado);
      }
    }
    if (this.vista() === 'diferencias') await this.buscarDiferencias();
    this.aviso.set('Operación registrada.');
  }

  private async ejecutar(tarea: () => Promise<void>): Promise<void> {
    this.ocupado.set(true);
    this.error.set('');
    this.aviso.set('');
    try { await tarea(); }
    catch (err) { this.error.set(err instanceof Error ? err.message : 'No se pudo completar la operación.'); }
    finally { this.ocupado.set(false); }
  }

  private nuevaEntrada() {
    return {
      moneda: 'PEN' as Moneda, importe: null as number | null, trayecto: 'BOVEDA:BANCO',
      esperado_anterior: null as number | null, idRegistro: null as number | null, idBanco: null as number | null,
      medioMaterial: 'SIN_DETERMINAR' as MedioMaterial,
      tipoContingencia: 'REASIGNAR' as TipoContingencia,
      cuenta_id: null as number | null, banco_movimiento_id: null as number | null, receptor: '',
      motivo: '', evidencia: '', observacion: '', denominaciones: '',
    };
  }
}

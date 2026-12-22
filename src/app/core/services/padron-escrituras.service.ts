import { inject, Injectable, signal } from '@angular/core';
import { esEscrituraIncierta } from '../../shared/utils/errores';
import { TipoPagador } from '../../pages/pagos/pago.model';
import { PagosService } from './pagos.service';

type Estado = 'pendiente' | 'incierta';
type Resultado = 'aplicada' | 'verificada' | Estado;

interface Operacion {
  estado: Estado;
  comprobar: () => Promise<boolean>;
}

@Injectable({ providedIn: 'root' })
export class PadronEscriturasService {
  private readonly pagos = inject(PagosService);
  // Las escrituras viven más que una ficha o instancia del componente.
  private readonly operaciones = signal(new Map<string, Operacion>());

  estado(recurso: string): Estado | undefined {
    return this.operaciones().get(recurso)?.estado;
  }

  anulacionPendiente(pagoId: number): boolean {
    return this.estado(`pago:${pagoId}`) === 'pendiente';
  }

  anularPago(
    pagoId: number, motivo: string, pagador: { tipo: TipoPagador; id: number }, sigueVigente: () => boolean,
  ): Promise<Resultado> {
    const consultar = () => this.pagos.obtenerPagoPorId(pagoId, pagador);
    return this.ejecutar(`pago:${pagoId}`, async enviar => {
      const pago = await consultar();
      if (!sigueVigente()) return;
      if (!pago) throw new Error('No se pudo confirmar el pago de esta ficha.');
      if (!pago.anulado) await enviar(() => this.pagos.anularPago(pagoId, motivo));
    }, async () => (await consultar())?.anulado === true);
  }

  async ejecutar(
    recurso: string,
    preparar: (enviar: (escribir: () => Promise<void>) => Promise<void>) => Promise<void>,
    comprobar: () => Promise<boolean>,
  ): Promise<Resultado> {
    const anterior = this.operaciones().get(recurso);
    if (anterior?.estado === 'pendiente') return 'pendiente';

    const operacion = { estado: 'pendiente' as const, comprobar: anterior?.comprobar ?? comprobar };
    this.actualizar(recurso, operacion);
    if (anterior) {
      // Una repetición tras un resultado incierto solo consulta el efecto del envío anterior.
      // Un resultado negativo no demuestra que el servidor haya terminado de procesarlo.
      try {
        if (await operacion.comprobar()) {
          this.actualizar(recurso);
          return 'verificada';
        }
      } catch {
        // La ausencia de confirmación conserva la protección sobre este recurso.
      }
      this.actualizar(recurso, { ...operacion, estado: 'incierta' });
      return 'incierta';
    }

    let enviada = false;
    try {
      await preparar(async escribir => {
        enviada = true;
        await escribir();
      });
      this.actualizar(recurso);
      return 'aplicada';
    } catch (error) {
      if (enviada && esEscrituraIncierta(error)) {
        this.actualizar(recurso, { ...operacion, estado: 'incierta' });
        return 'incierta';
      }
      this.actualizar(recurso);
      throw error;
    }
  }

  private actualizar(recurso: string, operacion?: Operacion): void {
    this.operaciones.update(actual => {
      const siguiente = new Map(actual);
      if (operacion) siguiente.set(recurso, operacion);
      else siguiente.delete(recurso);
      return siguiente;
    });
  }
}

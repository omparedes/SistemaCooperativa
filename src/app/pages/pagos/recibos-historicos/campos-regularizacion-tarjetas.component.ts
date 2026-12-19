import { Component, input, model } from '@angular/core';
import { MetodoRegularizacion, RegularizacionTarjetas } from './recibos-historicos.model';

@Component({
  selector: 'app-campos-regularizacion-tarjetas',
  standalone: true,
  template: `
    <fieldset [disabled]="deshabilitado()" class="grid gap-3 text-xs sm:grid-cols-2">
      <label class="grid gap-1">
        Período de cobranza *
        <input type="month" [value]="documento().periodo" (input)="asignar('periodo', $event)"
               class="rounded border p-2 dark:border-gray-600 dark:bg-gray-700"/>
      </label>
      <label class="grid gap-1">
        Importe documental (S/) *
        <input type="number" min="0" step="0.01" [value]="documento().importe_documental ?? ''"
               (input)="cambiarImporte($event)" class="rounded border p-2 dark:border-gray-600 dark:bg-gray-700"/>
      </label>
      <label class="grid gap-1 sm:col-span-2">
        Descripción del documento *
        <input [value]="documento().descripcion" (input)="asignar('descripcion', $event)"
               class="rounded border p-2 dark:border-gray-600 dark:bg-gray-700"/>
      </label>
      <label class="grid gap-1">
        Método según evidencia
        <select [value]="documento().metodo_pago ?? ''" (change)="cambiarMetodo($event)"
                class="rounded border p-2 dark:border-gray-600 dark:bg-gray-700">
          <option value="">Sin determinar</option>
          <option value="Efectivo">Efectivo</option>
          <option value="Transferencia">Transferencia</option>
          <option value="Mixto">Mixto</option>
          <option value="Otro">Otro</option>
        </select>
      </label>
      <label class="grid gap-1">
        Evidencia disponible {{ documento().metodo_pago ? '*' : '' }}
        <input [value]="documento().evidencia ?? ''" (input)="asignar('evidencia', $event)"
               class="rounded border p-2 dark:border-gray-600 dark:bg-gray-700"/>
      </label>
    </fieldset>
  `,
})
export class CamposRegularizacionTarjetasComponent {
  readonly documento = model.required<RegularizacionTarjetas>();
  readonly deshabilitado = input(false);

  asignar(campo: 'periodo' | 'descripcion' | 'evidencia', evento: Event): void {
    this.documento.update(doc => ({ ...doc, [campo]: (evento.target as HTMLInputElement).value }));
  }

  cambiarImporte(evento: Event): void {
    const importe = (evento.target as HTMLInputElement).valueAsNumber;
    this.documento.update(doc => ({ ...doc, importe_documental: Number.isFinite(importe) ? importe : null }));
  }

  cambiarMetodo(evento: Event): void {
    const metodo = (evento.target as HTMLSelectElement).value as MetodoRegularizacion | '';
    this.documento.update(doc => ({ ...doc, metodo_pago: metodo || null }));
  }
}

import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { CapacidadesBackend, CapacidadesSistemaService } from '../services/capacidades-sistema.service';

export function capacidadGuard(clave: keyof CapacidadesBackend): CanActivateFn {
  return async () => {
    const capSvc = inject(CapacidadesSistemaService);
    const router = inject(Router);
    try {
      const caps = await capSvc.cargar();
      if (caps[clave]) {
        return true;
      }
    } catch {
      return router.createUrlTree(['/']);
    }
    return router.createUrlTree(['/']);
  };
}

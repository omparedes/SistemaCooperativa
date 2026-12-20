# Guía Operativa — Revisión Rápida de Recibos Físicos Históricos (`v2.6.1` / `UX-001.R1`)

> **Importante:** Los recibos físicos históricos (`FIN-002A`) constituyen un registro documental independiente. Su revisión o conciliación **no** crea automáticamente nuevos pagos ERP, **no** altera saldos ni caja diaria y **no** consume correlativo `RIB-`.

## 1. Flujo estándar de revisión
1. Ingrese a **Recibos Físicos Históricos → Búsqueda y Revisión**.
2. Use los filtros (se conservan automáticamente al avanzar entre recibos) y observe los **indicadores de avance** de la página.
3. Pulse **Ver / Editar / Revisar** en el recibo deseado.
4. Elija el resultado mediante opciones comprensibles:
   - **Ingreso faltante:** cuando comprobó que no existe pago equivalente en el ERP.
   - **Conciliar con pago existente:** pulse **Buscar candidatos ERP elegibles** y haga clic en **Seleccionar** (o use la sección colapsable *Conciliación avanzada: ingresar ID de pago ERP manualmente* si el pago está fuera de ±7 días).
   - **Cubierto por saldo inicial o apertura:** exige sustento detallado (mínimo 10 caracteres).
   - **Observado / Pendiente de revisión / Anulado:** según corresponda.
5. Marque manualmente todas las **verificaciones contextuales** que haya comprobado. Ninguna aparece premarcada.
6. Revise la **Vista previa del registro de auditoría** (motivo y evidencia generados automáticamente). Agregue observaciones adicionales cuando sea útil u obligatorio.
7. Pulse **Confirmar revisión** o **Confirmar y siguiente pendiente** (atajo: `Ctrl+Enter`).

## 2. Manejo de errores y pérdida de conexión
- **Error de validación o rechazo del servidor:** el modal permanece abierto, sus datos se conservan y el mensaje aparece en la parte superior del modal enfocando el primer campo inválido.
- **Resultado incierto por pérdida de conexión:** el reenvío queda bloqueado para evitar duplicados o conflictos.
  - Pulse **Verificar resultado nuevamente** para comprobar en el servidor si la versión y el historial reflejan exactamente su operación.
  - Si la conexión continúa caída, pulse **Salir sin reenviar**; el sistema marcará localmente ese recibo y le exigirá revisar su estado e historial al reabrirlo antes de permitir nuevos envíos.

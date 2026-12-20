# Guía Operativa — Talonarios Físicos y Revisión Rápida (SIGCOOP v2.6.2)

> **Audiencia:** Administración y operadoras autorizadas con perfil **Caja** de la Cooperativa de Servicios Especiales Primero de Mayo.
> **Ámbito:** Módulo *Recibos Físicos Históricos 2026* (`FIN-002A`).
> **Nota de permisos (`AUD-UX2-H01`):** Las operadoras administrativas que digitalizan recibos históricos deben utilizar cada una su cuenta individual autorizada con perfil **Caja** (o **Administrador**). El perfil **Asistente** es solo de lectura y la revisión/conciliación continúa restringida exclusivamente a **Administrador**.

## 1. Principio fundamental

Los recibos físicos históricos son **un registro documental independiente**:
- No crean pagos nuevos en el ERP automáticamente.
- No alteran saldos, caja diaria, movimientos bancarios ni el correlativo `RIB-`.
- La existencia de un recibo físico **no** acredita automáticamente que el pago esté ausente del ERP.

## 2. Cómo registrar un nuevo talonario físico

1. Ingrese a **Recibos Físicos Históricos → Panel de Avance**.
2. Pulse el botón **`+ Nuevo talonario`**.
3. Complete los **5 datos principales**:
   - **Mes** de trabajo (enero a diciembre).
   - **Año** (por defecto `2026`).
   - **Tipo de talonario**: *Socios*, *Inquilinos* o *Mixto*.
   - **Primer número de recibo** (puede escribir ceros iniciales, por ejemplo `030260`).
   - **Último número de recibo** (por ejemplo `030402`).
4. Revise el **Resumen del talonario** que se calcula automáticamente:
   - *Nombre visible:* p.ej. `Socios — Enero 2026`.
   - *Código interno:* p.ej. `SOC-ENERO-2026` (si ya existe, el sistema sugiere `-2`, `-3`, etc.).
   - *Rango:* p.ej. `030260–030402`.
   - *Capacidad teórica:* `143 folios` (`último − primero + 1`). Esta capacidad **no** significa que todos los folios hayan sido emitidos ni reemplaza la meta confirmada.
5. Si necesita ajustar código interno, ámbito, fecha de corte real, estado activo u observaciones, abra la sección colapsable **Configuración avanzada**. La **serie física** está protegida (solo lectura): los sufijos `-2`, `-3` únicamente diferencian códigos internos y **no** crean nuevas series físicas.
6. Si el rango ingresado se superpone con un talonario **activo o inactivo**, el sistema mostrará una advertencia preventiva sin sugerir crear series artificiales.
7. Pulse **`Guardar talonario`**.

> **Nota sobre metas en el Panel de Avance:** Si filtra por *Tipo de pagador* (`Socios`, `Inquilinos`, `Terceros`) y no existe una meta específica para ese filtro, el indicador mostrará **«Sin meta específica para este filtro.»**. Retire el filtro para consultar el avance global respecto de la meta administrativa confirmada.

> **Compatibilidad con talonarios existentes:** Al editar un talonario ya registrado (como `SOC-ENERO`), el sistema conserva su código, serie, ámbito y fechas originales salvo que el Administrador los cambie expresamente en *Configuración avanzada*.

## 3. Cómo organizar y revisar por mes

1. Ingrese a **Búsqueda y Revisión**.
2. Filtre por **Año**, **Mes**, **Pagador** (*Socios*, *Inquilinos*, *Terceros*), **Talonario**, **Estado** o **Texto**.
3. Pulse **Ver / Editar / Revisar** en el recibo deseado.
4. La ventana modal se abre completa sobre la barra superior, con:
   - **Encabezado fijo:** número de recibo, pagador, fecha, importe, estado y cierre (`✕`).
   - **Zona central desplazable:** detalle de conceptos, opciones de revisión, candidatos ERP, verificaciones humanas, observaciones, vista previa e historial.
   - **Pie fijo:** botones `Cerrar`, `Confirmar revisión` y `Confirmar y siguiente pendiente` siempre visibles.

## 4. Las dos opciones principales de revisión

- **Ingreso faltante:** *El recibo físico corresponde a un pago que no está registrado en el ERP.*
- **Conciliar con pago existente:** *El recibo físico corresponde a un pago ya registrado en el ERP.* (Permite elegir un candidato ERP o ingresar un ID manual en la sección avanzada colapsable).

Como opciones secundarias se mantienen: **Observado**, **Pendiente de revisión** y **Anulado**.

> **Registros previos clasificados por apertura:** Si un documento antiguo fue clasificado como *Cubierto por saldo inicial o apertura*, la ventana mostrará un aviso informativo preservando su estado histórico sin reclasificarlo automáticamente.

## 5. Seguridad en la revisión

- Las casillas de verificación humana **nunca** se marcan solas.
- Si hay un error de validación o rechazo del servidor, la ventana permanece abierta, conserva sus datos y muestra el mensaje en el contexto de la operación.
- Ante una pérdida de conexión durante la confirmación, el reenvío se bloquea. Use **Verificar resultado nuevamente** o **Salir sin reenviar** y consulte el historial al volver a abrir el recibo.

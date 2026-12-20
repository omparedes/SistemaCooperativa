# Acta de Decisiones Administrativas Pendientes — Ejercicio 2027

> **Estado:** `PENDIENTE DE APROBACIÓN` — Ninguna de estas decisiones ha sido asumida unilateralmente por el equipo técnico. La activación operativa de `FIN-006` permanece **bloqueada** hasta contar con acta firmada.

| ID | Tema | Opciones principales | Recomendación técnica | Estado | Decisión aprobada |
|---|---|---|---|---|---|
| **DA-01** | Estructura de series 2027 | (A) Serie común única (`COM`) · (B) Series separadas (`SOC`, `INQ`, `COM`) | Evaluar volumen operativo; la arquitectura soporta ambas sin cambios de esquema. | Pendiente | |
| **DA-02** | Formato documental visible | Ej.: `SOC-2027-000001`, `INQ-2027-000001`, separador `-`, ancho `6` o `7` dígitos | Incluir siempre el ejercicio (`incluir_ejercicio = true`) para evitar colisiones interanuales. | Pendiente | |
| **DA-03** | Tratamiento de pagos mixtos | Asignar a serie `COMUN` vs serie del titular principal | Usar serie `COMUN` explícita para no depender solo de la identidad del pagador. | Pendiente | |
| **DA-04** | Regla de asignación de ejercicio | `FECHA_EMISION` (servidor Lima) vs `FECHA_PAGO` (efectiva) | `FECHA_EMISION` en servidor `America/Lima` para evitar ambigüedad ante pagos retrofechados. | Pendiente | |
| **DA-05** | Pagos de diciembre registrados en enero | Mantener ejercicio de emisión (enero 2027) vs retrofechar al 2026 | Definir procedimiento contable y asegurar cobertura de series si se usa `FECHA_PAGO`. | Pendiente | |
| **DA-06** | Política ante huecos de numeración | Permitir saltos por anulación/error vs procedimiento formal de sustento | Aceptar saltos documentados; **no** reutilizar correlativos anulados ni prometer ausencia absoluta de huecos. | Pendiente | |
| **DA-07** | Política de rectificaciones | Mantener `CONSERVAR_VINCULO` (1:1 actual) vs diseñar sustitución documental futura (`REQUIERE_REEMPLAZO_EXPRESO`) | Operar 2027 con `CONSERVAR_VINCULO`; planificar sustitución documental como iniciativa separada si es requerida. | Pendiente | |
| **DA-08** | Alcance de otros módulos | Mantener fuera `INT`, `REC`, Fondo Santa Rosa y Bóveda vs incorporarlos | Mantenerlos fuera en la primera etapa de transición 2027. | Pendiente | |
| **DA-09** | Diagnóstico histórico RIB 2026 (`H-05`) | Autorizar restauración aislada de `prod_pre_00113.dump` para consultas agregadas READ ONLY | Autorizar ejecución controlada para esclarecer los 4,540 registros históricos con diferencia de fecha. | Pendiente | |
| **DA-10** | Fecha y ventana de activación 2027 | Activación controlada el 01/01/2027 tras ventana de cierre 2026 | Exigir acta firmada, series vigentes cargadas y E2E autenticado (`H-06`) completado antes de habilitar. | Pendiente | |

## Aprobación directiva

- Presidente / Representante legal: `_________________________`  Fecha: `____/____/202__`
- Tesorería / Administración: `_________________________`  Fecha: `____/____/202__`
- Responsable Técnico: `_________________________`  Fecha: `____/____/202__`

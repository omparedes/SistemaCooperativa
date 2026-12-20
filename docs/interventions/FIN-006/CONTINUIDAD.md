# Registro de Continuidad — FIN-006 · Numeración Documental y Transición 2027

**Rama de trabajo:** `codex/fin-006-numeracion-ejercicio-2027`  
**SHA línea base productiva:** `c9481f38bed7de579a8a3f3bfde556034ee73903` (última migración productiva: `00112`)  
**SHA candidato original auditado (`AUD-FIN-006`):** `b0927271e861fa3017adf403d1b2a1e258c0c556`  
**Migración reservada:** `00113` (`supabase/migrations/00113_fin006_numeracion_documental.sql`) — *NO aplicada en producción*  
**Estado productivo:** Intacto (FIN-004.1 en fase Instalado; FIN-005 con escrituras suspendidas; FIN-006 deshabilitado por defecto).  
**Objetivo técnico:** Lunes 21 de diciembre de 2026, 08:00 America/Lima (margen de contingencia hasta 10:00).

## Estado de Checkpoints

| Checkpoint | Descripción | Estado | Evidencia / Artefactos |
| :--- | :--- | :--- | :--- |
| `HANDOFF-001` | Recuperación y validación de contexto local | Completado | Rama base `c9481f3`, `00113` libre |
| `FIN-006.C1–C5` | Implementación inicial y paquete `FIN-006_Candidato_Privado.zip` | Completado | SHA `b092727`, PG17 `20/20`, `ng test` `75/75` |
| `AUD-FIN-006` | Auditoría independiente (`OBS-01`–`OBS-08`) | Completado | Dictamen **Conforme condicionado** (P0:0, P1:2, P2:4, P3:1) |
| `FIN-006.R1` | Prevención de colisiones e identificadores ambiguos (`H-01`) | Completado | `validar_compatibilidad_serie()`, `R1-H01A/B/C`, `R1-HISTORICO` |
| `FIN-006.R2` | Activación efectiva, cobertura vigente y no omisión (`H-04`) | Completado | `cobertura_vigente()`, `toggle_control`, `00113_reactivar.sql`, `R2-H04A/B` |
| `FIN-006.R3` | Restricción a `CONSERVAR_VINCULO` (`H-03`) | Completado | `CHECK` SQL, RPC y UI Angular; `R3-H03`, `R3-CICLO` |
| `FIN-006.R4` | Pruebas reales Angular PDF, deuda `DEBT-RIB-001` y regresión 68 huellas | Completado (con pendientes externos `H-05`/`H-06` E2E en vivo) | `ng_test` `77/77`, `pg_aceptacion_r1_r3.py`, `DEBT-RIB-001.md` |

## Siguiente Acción Concreta

Segunda auditoría independiente de Codex sobre el commit de remediación `FIN-006.R1–R4` y `FIN-006_R1-R4_Candidato_Privado.zip`.

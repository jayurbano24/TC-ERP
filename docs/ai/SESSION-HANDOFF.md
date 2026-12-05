# TC-ERP — Session handoff (continuidad entre chats)

Plantilla para **recuperar sesiones** sin reinyectar 100K+ de historial. Copiar la sección **Checkpoint activo** al iniciar un chat nuevo (@-mention este archivo).

**Última actualización:** 2026-12-04  
**Auditoría tokens:** [CURSOR-TOKEN-OPTIMIZATION-AUDIT.md](./CURSOR-TOKEN-OPTIMIZATION-AUDIT.md)

---

## Cómo usar

1. Al **cerrar** un hilo largo: completar CP1–CP5 abajo (5 min).
2. Chat **nuevo**: pegar solo **Checkpoint activo** + enlaces `docs/...`; no pegar transcripts.
3. Un chat = **un módulo** (taller, KPI, UI, DB, release).

---

## Checkpoint activo

<!-- Mantener ≤ ~80 líneas / ~2K tokens -->

| Campo | Valor |
|-------|--------|
| **Módulo** | Taller — idempotencia / anti doble Guardar |
| **Rama git** | `audit/architecture-integrity-2026-10-29` |
| **Commit cursor chore** | `chore(cursor): optimize scoped rules and AI workflow context` — `git log -1 --oneline` |
| **Cambios pendientes (fuera chore)** | KPI QC WIP en `src/lib/database/kpi*`, `src/components/dashboard/kpi/*`; lab docs/scripts |
| **Prod referencia** | `ff82990` — no deploy sin OK |
| **Objetivo** | Eliminar doble POST Guardar; idempotency UUID obligatorio |

### Hecho

- Lock síncrono + `operateSubmitting`; keys por lote; API idempotency required
- Doc `docs/audits/TC-ERP-WORKSHOP-IDEMPOTENCY-VALIDATION.md`
- Commit pendiente: `fix(workshop): prevent duplicate submissions and enforce operation idempotency`

### Decisiones arquitectónicas

- SSOT rules en `.cursor/rules/`; no duplicar MDM/TECHCORP en user rules
- MCP/skills: perfiles manuales; Cursor no auto-cambia perfil
- Huecos KPI/kiosko: @mention operational-ux si aplica

### Pruebas

| Prueba | Resultado |
|--------|-----------|
| Validación globs (Test-Path) | PASS |
| Vitest / build negocio | omitido (sin cambios funcionales en chore) |

### Bloqueos

- **P0** user rules: manual ([P0-USER-RULES-CHECKLIST.md](./P0-USER-RULES-CHECKLIST.md))
- **P5** medición: registrar chats nuevos en [TOKEN-MEASUREMENT-MATRIX.md](./TOKEN-MEASUREMENT-MATRIX.md)

### Próximos pasos

1. `npm run test:integration:workshop-operate` en isolated + QA fase 6
2. Deploy taller fix tras OK operaciones
3. KPI QC commit separado si se aprueba

### Archivos clave

- `.cursor/rules/*.mdc`, `AGENTS.md`, `docs/ai/CURSOR-TOKEN-OPTIMIZATION-AUDIT.md`

### Evidencia

- Dictamen por fase: audit §9–§11

---

## Puntos de control (CP)

Use estos códigos en el handoff y en commits/PR.

| CP | Nombre | Cuándo |
|----|--------|--------|
| **CP0** | Scope | Módulo elegido; rules/MCP mínimos (ver auditoría tokens) |
| **CP1** | Diagnóstico | Causa raíz documentada o enlace `docs/audits/...` |
| **CP2** | UX operativa | Bloqueos explicados, idempotencia/estados si aplica taller |
| **CP3** | Verificación | Tests + reconciliación SQL si hay KPIs |
| **CP4** | Dictamen | PASS / FAIL / BLOCKED — condiciones de deploy |
| **CP5** | Cierre | Handoff actualizado; **nueva sesión** si conversación > ~80K tokens |

---

## Snapshots por línea de trabajo (referencia)

### Workshop — KPI QC (2026-12-04)

| CP | Estado |
|----|--------|
| CP1 | PASS — SSOT `workshopQcOutcomeMetrics`, policy `listo` / `rechazado_qc` |
| CP3 | 14/14 vitest; SQL 7d 1143/1138/5 |
| CP4 | **PASS (despliegue condicionado)** — sin smoke UI E2E |
| Commit | Pendiente autorización usuario |
| Doc | `docs/audits/TC-ERP-WORKSHOP-QC-KPI-VALIDATION.md` |
| Nota scope | `REPARACIÓN COMPLETADA` → validación **no** cuenta en KPI inspector |

### Workshop — Taller 409 (análisis)

| CP | Estado |
|----|--------|
| CP1 | Doble POST / sin lock Guardar; 409 correcto en servidor |
| CP4 | Fix UX **no** en prod; propuesta idempotency + refresh cola |
| Doc | (en transcript / auditorías taller si existen) |

### Tokens / Cursor (2026-12-04)

| CP | Estado |
|----|--------|
| CP1 | Auditoría `docs/ai/CURSOR-TOKEN-OPTIMIZATION-AUDIT.md` |
| CP5 | **P1 en repo:** globs `UIX-UI` + `operational-ux`; `AGENTS.md`; perfiles `docs/ai/MCP-WORKFLOW-PROFILES.md` |
| P0 | Manual usuario: TECHCORP fuera, sin dup MDM, Git/PR corto — medir en chat nuevo |

---

## Registro de avances (log breve)

| Fecha | Módulo | Avance | Commit | Pruebas | Siguiente |
|-------|--------|--------|--------|---------|-----------|
| 2026-12-04 | QC KPI | Cierre auditoría local | — | 14/14 | commit/deploy si OK |
| 2026-12-04 | Cursor tokens | P1–P6 cierre + chore commit | `chore(cursor):…` | globs OK | P0 + mediciones M1–M5 |

---

## Frase tipo para chat nuevo

```text
TC-ERP handoff: leer @docs/ai/SESSION-HANDOFF.md (Checkpoint activo).
Restricciones: no push/deploy, no Supabase prod writes, mantener RLS.
Tarea: [una sola tarea].
```
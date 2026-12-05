# TC-ERP — Session handoff (continuidad entre chats)

**Última actualización:** 2026-12-04  
**Auditoría tokens:** [CURSOR-TOKEN-OPTIMIZATION-AUDIT.md](./CURSOR-TOKEN-OPTIMIZATION-AUDIT.md)

---

## Checkpoint activo

| Campo | Valor |
|-------|--------|
| **Módulo** | Taller P1 idempotencia — **cerrado QA** |
| **Rama** | `audit/architecture-integrity-2026-10-29` |
| **Commits** | `e9a4894` · `bccc5d7` · `7145662` + commit QA cierre (ver `git log`) |
| **GO** | **Sí** empaquetar; push/deploy solo con tu OK |
| **Migraciones** | **Ninguna nueva** — RPC 289 existente |

### Hecho

- PG **42/42**; QA Playwright **7/7** (`test:qa:workshop-idempotency`)
- Legacy API: `IDEMPOTENCY_KEY_REQUIRED` + Ctrl+F5
- Fix Bearer `operate-batch`; evidencia `.tmp-workshop-idempotency-qa-evidence.json`

### Próximo paso operativo

1. SQL solo lectura §10 en audit workshop idempotency  
2. Deploy atómico Vercel cuando autorices  

### Archivo clave

- [TC-ERP-WORKSHOP-IDEMPOTENCY-VALIDATION.md](../audits/TC-ERP-WORKSHOP-IDEMPOTENCY-VALIDATION.md)

---

## Cómo usar

1. Al cerrar hilo: actualizar checkpoint (5 min).
2. Chat nuevo: @ `SESSION-HANDOFF.md` + audit taller.
3. Un chat = un módulo.

## Puntos de control (CP)

| CP | Nombre | Cuándo |
|----|--------|--------|
| **CP0** | Scope | Módulo elegido |
| **CP1** | Diagnóstico | `docs/audits/...` |
| **CP2** | UX operativa | Taller / idempotencia |
| **CP3** | Pruebas | Vitest / PG / QA script |
| **CP4** | Seguridad | Sin prod sin OK |
| **CP5** | Handoff | Este archivo |
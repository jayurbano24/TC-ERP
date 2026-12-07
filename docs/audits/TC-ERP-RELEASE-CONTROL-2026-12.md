# TC-ERP — Control de releases (dic 2026)

**Actualizado:** 2026-12-07 (GT)

## Líneas de release (no mezclar)

| Línea | Rama | Vercel / prod | Migraciones prod | Estado |
|-------|------|---------------|------------------|--------|
| **R1 — Hotfix login** | `release/2026-12-07-login-hydration` | **Sí** — solo frontend | Ninguna | Listo para merge → `main` |
| **R2 — Plantillas HTML** | `feat/html-template-management` | **No** hasta gate | `318` solo QA aislado | UI+API en preview; catálogo DB pendiente prod |
| **R3 — RELEASE 04 / D1 / KPI** | `release/04-*`, `feat/cac-*` | Según gate propio | Según gate | Independiente de R1/R2 |
| **R4 — AUTH-02 prod-local** | `feat/cac-*` / docs | No despliegue (scripts) | No | Cert G1–G12 documentado |

## R1 — Criterios de promoción (login hydration)

- Archivos: `src/components/auth/LoginFormCard.tsx`, `src/app/page.tsx`
- Cambios: `suppressHydrationWarning` en inputs; error `?error=` vía `useEffect`; **mantener** `clearAuthRecoveryHalt()`
- Pruebas: smoke login en preview; consola sin hydration mismatch (extensiones pueden seguir inyectando atributos — warning suprimido en inputs)
- **Excluir** de este deploy: migración `318`, `/administracion/plantillas`, WIP taller/D1

## R2 — Gate prod plantillas HTML (bloqueado)

1. QA aislado: `npm run qa:html-templates:certify` → PASS
2. UAT UI en stack `:54331`
3. Aprobación explícita negocio + DBA
4. Aplicar `318_html_print_template_management.sql` en prod (ventana)
5. Preview prod-local con GERENTE GENERAL
6. Recién entonces merge a `main` + promote Vercel

## Flujo Git → Vercel (estándar)

1. Rama `release/*` desde `origin/main` (diff mínimo).
2. PR → `main` (revision + CI si aplica).
3. Merge `main` → deploy producción Vercel (proyecto vinculado a `jayurbano24/TC-ERP`).
4. **No** `vercel --prod` desde `feat/html-template-management` ni ramas con migraciones no aplicadas en prod.

## Evidencia

| Release | Artefacto |
|---------|-----------|
| R1 | Commit SHA en `main` post-merge; URL deployment Vercel |
| R2 | `.tmp-html-templates-qa-cert.json`; este doc § R2 |

## Separación permisos

- **TC-ERP RBAC:** Supabase / `app_can` — no sustituye gate de release.
- **GitHub / Vercel:** merge y promote requieren credenciales del operador (`gh auth login`, scope Vercel `synergycores`).
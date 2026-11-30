# TC-ERP ↔ TC-LAB — Fase 1.3 (corte temporal + delimitación por tecnología)

**Fecha:** 2026-11-29  
**Alcance:** motor informativo (sin Gate 01 prod). **Sin** push / merge / deploy / migraciones prod / cambios RPC 279–289.

---

## 1. Política de negocio

### 1.1 Tecnologías en alcance

| Catálogo `technologies.name` | UUID (prod) |
| :--- | :--- |
| **ONT** (GPON) | `301ed19a-1bf6-4745-bdfe-fe8b97b625b2` |
| **EMTA 3.0** | `cdb3b1eb-3cac-43f8-aadb-288f24d02fd7` |
| **EMTA 3.1** | `5a9cf06e-182e-4d77-9b34-c58c8a5f4e2f` |

Fuera de alcance (ejemplos verificados): IPTV, STB-HFC, DTH, ADSL, VDSL, WTTH, etc.

### 1.2 Obligatoriedad (las tres condiciones)

1. Tecnología en alcance (UUID / nombre de catálogo).  
2. Ciclo operativo **≥** `lab_gate_effective_from` (`2026-11-29`, America/Guatemala).  
3. Gate autorizado: `INITIAL_DIAGNOSTIC` | `QUALITY_CONTROL` | `DISPATCH`.

Si falla alguna → **no** bloquear por certificación de laboratorio (Fase 1 informativo).

### 1.3 No retroactividad

- Sin backfill de ~4 306 equipos en diagnóstico.  
- Sin recertificación histórica.  
- Sin bloqueo retroactivo por ausencia de cert.

---

## 2. SSOT de código

| Dominio | Archivo |
| :--- | :--- |
| Tecnologías | `domain/labGateTechnologyScope.ts` |
| Fecha de corte | `domain/labGateEffectiveFrom.ts` |
| Composición obligatoriedad | `domain/labGateMandatory.ts` |
| Motor | `domain/lab-certification.policy.ts` |

La API y el batch consumen solo `validateLabGateFromRuns` / servicios aplicación — **sin** reglas duplicadas en frontend.

**Resolución de tecnología:** `series` → `models.model_id` → `technologies.id` / `name`.

---

## 3. Estados del motor

| Estado | Significado |
| :--- | :--- |
| `PASS` / `FAIL` | Certificación válida / no aprobada (solo si obligatorio) |
| `MISSING` | Sin corrida en ciclo vigente |
| `EXPIRED` | Corrida de ciclo anterior (antes `STALE` interno) |
| `NOT_APPLICABLE_TECHNOLOGY` | Fuera de alcance — **no** es PASS |
| `NOT_APPLICABLE_LEGACY_CYCLE` | Ciclo anterior al corte — **no** es PASS |
| `REQUIRES_REVIEW` | Tecnología o ingreso no confiable — **no** exención automática |

Estados técnicos internos (`INCOMPLETE`, `ABORTED`, `INVALID`, …) se conservan en evaluación profunda.

---

## 4. Operaciones futuras (diseño Fase 2 — no activo)

Para ONT / EMTA 3.0 / 3.1 en ciclo obligatorio, el bloqueo transaccional futuro aplica a transiciones hacia reparación avanzada, reacondicionamiento, QC y despacho según gate — **sin** impedir recepción, identificación ni diagnóstico para obtener cert.

Lotes mixtos: evaluación **por equipo**; atomicidad RPC según contrato 1.2 (279/289).

---

## 5. Criterios de aceptación

| # | Criterio | Prueba |
| :---: | :--- | :--- |
| 1–3 | ONT / EMTA 3.0 / 3.1 MISSING y PASS | `labGateMandatoryMatrix.test.ts` |
| 4–6 | IPTV / STB / DTH exentos sin corrida | misma suite |
| 7 | Tecnología desconocida → `REQUIRES_REVIEW` | SSOT + matriz |
| 8–9 | Ciclos legados ONT/EMTA | matriz + temporal |
| 10 | Reingreso post-corte | matriz |
| 11 | Lote mixto ONT + IPTV | matriz |
| 12 | Corte temporal | `labGateTemporalPolicy.test.ts` |
| 13 | UUID catálogo | `labGateTechnologyScope.test.ts` |

---

## 6. Evidencia de pruebas

```bash
npm run test:unit -- src/modules/lab-certification
```

**Resultado esperado:** suite `lab-certification` en verde (ver salida de CI local en consolidación).

---

## 7. Dictamen

| Componente | Dictamen |
| :--- | :---: |
| Delimitación tecnología + temporal | **PASS** |
| UI / batch informativo | **PASS** |
| Gate 01 producción | **BLOCKED** |
| E2E JWT | **BLOCKED** |

**Global Fase 1.3:** **PASS**. Fase 2 requiere autorización explícita.

---

## 8. Seguimiento

- RPC / seguridad: [`TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md`](./TC-ERP-LAB-DIAGNOSTIC-GATE-PHASE-1.2.md)  
- Implementación base Fase 1: `802b5cf63507522536ebea3f443db629fd1482c4`
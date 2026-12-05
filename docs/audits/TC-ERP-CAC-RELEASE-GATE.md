# TC-ERP — CAC Classification Release Gate (G9)

**Estado:** PRE-RC — sin deploy  
**Depende de:** `TC-ERP-CAC-REGRESSION-EVIDENCE.md` completo

---

## Release candidate (planeado)

| Commit | Contenido |
|--------|-----------|
| 1 | `fix(cac): preserve structured classification failures` |
| 2 | `fix(cac): enforce transactional guide completion` |
| 3 | `test(cac): certify classification integrity and retries` |

**Migración propuesta:** `304_cac_classify_structured_total_rejection.sql` (nombre tentative) — reemplazo función `classify_equipment_batch_tx` bloque `v_valid_units = 0`.

---

## Orden de despliegue (cuando se autorice)

1. Migración SQL prod (función only, sin DML datos).  
2. Deploy app atomico (Backoffice + API classify).  
3. Smoke: CAC-01 + CAC-02 + CAC-04 en staging/prod prueba.  
4. Monitoreo 48h: tasa `classification_outcome=rejected_all`, toasts con `Ref. soporte`, tickets «OS fantasma».

---

## Rollback

| Capa | Acción |
|------|--------|
| App | Redesplegar build anterior |
| SQL | Redeploy función anterior (`303`) — compatible si no se alteró writer |

---

## Riesgos residuales

| ID | Riesgo | Severidad |
|----|--------|-----------|
| R1 | Operadores ven más «guía pendiente» tras quitar CLASIFICADO early | Baja — UX honesta |
| R2 | P1 finalize RPC no incluido en RC1 | Media — P0 reduce pero no unifica TX browser+DB |
| R3 | Lote SAP UI ≠ `sap_document_number` en BD | Baja — soporte con corr + guía recepción |

---

## Criterio GO

- [ ] G7 CAC-01…20 PASS en aislado  
- [ ] G8 regresión sin nuevos TS errors en paths tocados  
- [ ] Aprobación operaciones + auditoría causa raíz  
- [ ] **Sin** apply prod hasta OK explícito  

---

## Compatibilidad

| Componente | Impacto |
|------------|---------|
| `classify_equipment_batch_tx` | Ampliación contrato (RETURN vs RAISE rechazo total) |
| Browser Backoffice | `completeCurrentGuides`, `persistEquipmentOnComplete` |
| API `classify-equipment-batch` | Mismo runner |
| PostgREST | Sigue HTTP 200 con payload rechazo (mejor que 400 genérico) |
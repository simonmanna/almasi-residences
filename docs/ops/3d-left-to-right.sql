-- 3D maquette: residences read left to right A, B, C… from the opening view.
-- Run once on production after deploying the re-lettered volumes
-- (packages/types/src/building.ts). Residence codes, areas and prices are untouched;
-- only "modelSlot" (which 3D volume a residence occupies) changes.
-- Idempotent: a second run changes nothing.
--
--   dc exec -T postgres psql -U avida avida < docs/ops/3d-left-to-right.sql

BEGIN;

-- Ground floor is coded B, C, D, E; its four volumes are lettered A–D left to right.
UPDATE "Unit" u
SET "modelSlot" = v.slot
FROM "Floor" f, (VALUES ('B', 'A'), ('C', 'B'), ('D', 'C'), ('E', 'D')) AS v(code, slot)
WHERE u."floorId" = f."id"
  AND f."level" = 0
  AND upper(u."code") = v.code
  AND u."archivedAt" IS NULL
  AND u."modelSlot" IS DISTINCT FROM v.slot;

-- Levels 1–4: the letter is the position, so drop pins left from the old lettering.
UPDATE "Unit" u
SET "modelSlot" = NULL
FROM "Floor" f
WHERE u."floorId" = f."id"
  AND f."level" BETWEEN 1 AND 4
  AND u."modelSlot" IS NOT NULL;

-- Check: every live residence on levels 0–4, in the order the 3D reads them.
SELECT f."level", u."code", u."modelSlot", u."areaSqm", u."priceMinor"
FROM "Unit" u JOIN "Floor" f ON f."id" = u."floorId"
WHERE u."archivedAt" IS NULL AND f."level" BETWEEN 0 AND 4
ORDER BY f."level", coalesce(u."modelSlot", u."code");

COMMIT;

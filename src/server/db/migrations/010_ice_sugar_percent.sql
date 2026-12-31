-- Owner's call (2026-12-30): Ice level and Sugar level read as percentages everywhere. The ticket
-- and the receipt print option names without their group, so each name keeps its noun
-- (Ice 50%, Sugar 0%). Only menus' standard options change; past orders keep the names they had.
UPDATE variants
SET name = CASE preset_key
    WHEN 'NORMAL' THEN 'Ice 100%'
    WHEN 'LESS' THEN 'Ice 50%'
    WHEN 'NONE' THEN 'Ice 0%'
  END
WHERE preset_key IN ('NORMAL', 'LESS', 'NONE')
  AND variant_group_id IN (SELECT id FROM variant_groups WHERE preset = 'ICE_LEVEL');

UPDATE variants
SET name = CASE preset_key
    WHEN 'NORMAL' THEN 'Sugar 100%'
    WHEN 'LESS' THEN 'Sugar 50%'
    WHEN 'NONE' THEN 'Sugar 0%'
  END
WHERE preset_key IN ('NORMAL', 'LESS', 'NONE')
  AND variant_group_id IN (SELECT id FROM variant_groups WHERE preset = 'SUGAR_LEVEL');

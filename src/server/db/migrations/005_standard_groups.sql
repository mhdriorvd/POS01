-- Marks option groups made by the menu form's standard groups (Temperature, Size, Ice level,
-- Sugar level) and which standard option each row is, so the form can read them back and the
-- cashier can lock Ice level to No ice when Hot is picked. NULL for groups the owner built by hand.
ALTER TABLE variant_groups ADD COLUMN preset TEXT NULL CHECK (preset IN ('TEMPERATURE', 'SIZE', 'ICE_LEVEL', 'SUGAR_LEVEL'));
ALTER TABLE variants ADD COLUMN preset_key TEXT NULL CHECK (preset_key IN ('ICED', 'HOT', 'REGULAR', 'LARGE', 'JUMBO', 'NORMAL', 'LESS', 'NONE'));

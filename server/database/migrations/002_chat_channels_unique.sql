-- =====================================================================
-- MIGRATION 002: Make chat channel (name, type) unique
-- =====================================================================
-- This lets seed.sql safely insert the global lobby with
-- ON CONFLICT DO NOTHING so the seed script is idempotent.
-- Written defensively so it is safe on databases whose baseline
-- already created the constraint.
-- =====================================================================

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'chat_channels_name_type_unique'
    ) THEN
        ALTER TABLE chat_channels
            ADD CONSTRAINT chat_channels_name_type_unique UNIQUE (name, type);
    END IF;
END
$$;

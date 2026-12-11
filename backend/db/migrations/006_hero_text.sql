ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS hero_title TEXT,
  ADD COLUMN IF NOT EXISTS hero_subtitle TEXT,
  ADD COLUMN IF NOT EXISTS hero_sublabel TEXT,
  ADD COLUMN IF NOT EXISTS hero_description TEXT,
  ADD COLUMN IF NOT EXISTS hero_cta_text TEXT,
  ADD COLUMN IF NOT EXISTS hero_text_align TEXT DEFAULT 'left';

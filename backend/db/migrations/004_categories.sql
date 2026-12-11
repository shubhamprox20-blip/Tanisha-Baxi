CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  slug VARCHAR(80) NOT NULL UNIQUE,
  label VARCHAR(120) NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO categories (slug, label, sort_order) VALUES
  ('featured', 'Featured', 1),
  ('cherry', 'Tops', 2),
  ('sage', 'Bottoms', 3),
  ('dust', 'Add Ons', 4)
ON CONFLICT (slug) DO NOTHING;

-- Shipping address snapshot & atelier dispatch tracking on orders.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS client_name VARCHAR(190),
  ADD COLUMN IF NOT EXISTS client_phone VARCHAR(40),
  ADD COLUMN IF NOT EXISTS shipping_address TEXT,
  ADD COLUMN IF NOT EXISTS dispatch_status VARCHAR(30) NOT NULL DEFAULT 'pending';

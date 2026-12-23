-- Add opaque tracking token hash for public QR order status & SSE authentication
ALTER TABLE orders ADD COLUMN tracking_token_hash TEXT;

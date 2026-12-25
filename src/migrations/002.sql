ALTER TABLE users ADD COLUMN chat_epoch INTEGER NOT NULL DEFAULT 0;
-- Older connections were granted browser-only approval. Preserve that consent.
ALTER TABLE assistant_links ADD COLUMN client_checkout BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE conversation ADD COLUMN cards JSON;
ALTER TABLE conversation ADD COLUMN search_context JSON;
ALTER TABLE conversation ADD COLUMN profile_key TEXT;

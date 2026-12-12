-- The board's timezone (spec 233 AC-5): an IANA zone name, UTC until the owner sets it. The API
-- checks the name against the backend's tz database; the store keeps only its length.
ALTER TABLE boards
    ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'
        CHECK (octet_length(timezone) BETWEEN 1 AND 64);

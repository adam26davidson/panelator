-- The board's timezone (spec 233 AC-5): an IANA zone name, `UTC` until set. A migration that has
-- merged to main is never edited: a change is a new file.
ALTER TABLE boards
    ADD COLUMN timezone TEXT NOT NULL DEFAULT 'UTC'
        CONSTRAINT boards_timezone_length CHECK (octet_length(timezone) BETWEEN 1 AND 64);

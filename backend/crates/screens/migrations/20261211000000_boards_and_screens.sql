-- Boards, their screens and each board's applied screen (spec 217 AC-2). A migration that has merged
-- to main is never edited: a change is a new file.

CREATE TABLE boards (
    id                UUID PRIMARY KEY,
    name              TEXT NOT NULL UNIQUE CHECK (name ~ '^[a-z0-9][a-z0-9-]{0,38}$'),
    firmware_version  TEXT NOT NULL CHECK (octet_length(firmware_version) BETWEEN 1 AND 64),
    width             INTEGER NOT NULL CHECK (width BETWEEN 1 AND 16384),
    height            INTEGER NOT NULL CHECK (height BETWEEN 1 AND 16384),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_hello_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    applied_config    JSONB,
    applied_at        TIMESTAMPTZ,
    applied_screen_id UUID,
    CHECK ((applied_config IS NULL) = (applied_at IS NULL)),
    CHECK (applied_screen_id IS NULL OR applied_config IS NOT NULL)
);

CREATE TABLE screens (
    id         UUID PRIMARY KEY,
    board_id   UUID NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name       TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 64 AND name !~ '[[:cntrl:]]'),
    config     JSONB NOT NULL,
    revision   INTEGER NOT NULL DEFAULT 1 CHECK (revision >= 1),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (board_id, name)
);

ALTER TABLE boards
    ADD CONSTRAINT boards_applied_screen_fk
    FOREIGN KEY (applied_screen_id) REFERENCES screens (id) ON DELETE SET NULL;

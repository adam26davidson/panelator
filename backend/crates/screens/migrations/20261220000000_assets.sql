-- Uploads, the frames of each board's applied screen, the resolved applied config, and the files to
-- delete (spec 349 AC-7).
CREATE TABLE assets (
    id         uuid PRIMARY KEY,
    board_id   uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name       text NOT NULL,
    width      integer NOT NULL,
    height     integer NOT NULL,
    frames     integer NOT NULL,
    delays_ms  jsonb NOT NULL,
    file_bytes bigint NOT NULL,
    key        text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX assets_board ON assets (board_id);

CREATE TABLE applied_frames (
    board_id uuid NOT NULL REFERENCES boards (id) ON DELETE CASCADE,
    name     text NOT NULL,
    asset_id uuid NOT NULL,
    width    integer NOT NULL,
    height   integer NOT NULL,
    frames   integer NOT NULL,
    bytes    integer NOT NULL,
    sha256   bytea NOT NULL,
    key      text NOT NULL,
    position integer NOT NULL,
    PRIMARY KEY (board_id, name)
);

-- The config the board is sent. NULL for a screen applied before this migration, which has no image:
-- the applied config is then read in its place.
ALTER TABLE boards ADD COLUMN applied_resolved jsonb;

-- A file to delete once due_at has passed. A key is listed before its file is written.
CREATE TABLE asset_trash (
    key    text PRIMARY KEY,
    due_at timestamptz NOT NULL
);

-- A row that goes, by a cascade too, lists its file in the same transaction.
CREATE FUNCTION list_asset_file() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO asset_trash (key, due_at) VALUES (OLD.key, now())
    ON CONFLICT (key) DO UPDATE SET due_at = now();
    RETURN OLD;
END
$$;

CREATE TRIGGER assets_file AFTER DELETE ON assets
    FOR EACH ROW EXECUTE FUNCTION list_asset_file();
CREATE TRIGGER applied_frames_file AFTER DELETE ON applied_frames
    FOR EACH ROW EXECUTE FUNCTION list_asset_file();

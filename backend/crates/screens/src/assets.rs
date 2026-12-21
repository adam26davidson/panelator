//! Uploads, applied frames and the files to delete (spec 349 AC-7, AC-8, AC-10, AC-15).

use panelator_wire::ScreenConfig;
use sqlx::types::Json;
use sqlx::{PgConnection, Postgres, Transaction};
use time::OffsetDateTime;
use uuid::Uuid;

use crate::{BoardKey, Result, Store, StoreError, side};

/// The most uploads a board holds.
pub const MAX_ASSETS: i64 = 32;
/// The most bytes of a board's uploads together.
pub const MAX_LIBRARY_BYTES: i64 = 67_108_864;

/// An upload to record.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct NewAsset {
    /// The board it belongs to.
    pub board: Uuid,
    /// The name its owner gave it.
    pub name: String,
    /// The picture's width.
    pub width: u16,
    /// The picture's height.
    pub height: u16,
    /// Its frame count.
    pub frames: u16,
    /// The delay of each frame, shortened; empty for a still.
    pub delays_ms: Vec<u16>,
    /// The size of its file.
    pub file_bytes: u64,
    /// Where its file is, listed with [`Store::list_key`].
    pub key: String,
}

/// An upload.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AssetRow {
    /// Its id.
    pub id: Uuid,
    /// The name its owner gave it.
    pub name: String,
    /// The picture's width.
    pub width: u16,
    /// The picture's height.
    pub height: u16,
    /// Its frame count.
    pub frames: u16,
    /// The delay of each frame, shortened; empty for a still.
    pub delays_ms: Vec<u16>,
    /// Where its file is.
    pub key: String,
    /// The size of its file.
    pub file_bytes: u64,
    /// When it was uploaded.
    pub created_at: OffsetDateTime,
    /// Whether the applied screen names it.
    pub applied: bool,
}

/// One asset's frames of a board's applied screen.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct FramesRow {
    /// Their name.
    pub name: String,
    /// The upload they were made from.
    pub asset: Uuid,
    /// The width of a frame.
    pub width: u16,
    /// The height of a frame.
    pub height: u16,
    /// How many frames.
    pub frames: u16,
    /// Their length in bytes.
    pub bytes: u32,
    /// The SHA-256 of the bytes.
    pub sha256: [u8; 32],
    /// Where their file is.
    pub key: String,
}

/// A board's applied screen as the board is sent it.
#[derive(Clone, Debug, PartialEq)]
pub struct Applied {
    /// The resolved config.
    pub config: ScreenConfig,
    /// The frames it names, in the order it names them.
    pub frames: Vec<FramesRow>,
}

/// What an apply records beside the config as written, for a screen that names an image.
#[derive(Clone, Debug)]
pub struct Resolved<'a> {
    /// The config with each reference replaced by its frames.
    pub config: &'a ScreenConfig,
    /// Exactly the frames it names, in order; the flag marks one made for this apply, whose key is
    /// listed.
    pub frames: &'a [(FramesRow, bool)],
}

macro_rules! frames_row {
    ($r:expr) => {
        FramesRow {
            name: $r.name,
            asset: $r.asset_id,
            width: side($r.width),
            height: side($r.height),
            frames: side($r.frames),
            bytes: u32::try_from($r.bytes).unwrap_or(0),
            sha256: $r.sha256.try_into().unwrap_or([0; 32]),
            key: $r.key,
        }
    };
}

/// The applied frames of `board`, in order.
pub(crate) async fn frames_of(db: &mut PgConnection, board: Uuid) -> Result<Vec<FramesRow>> {
    let rows = sqlx::query!(
        "SELECT name, asset_id, width, height, frames, bytes, sha256, key
         FROM applied_frames WHERE board_id = $1 ORDER BY position",
        board
    )
    .fetch_all(db)
    .await?;
    Ok(rows.into_iter().map(|r| frames_row!(r)).collect())
}

/// Takes `key` off the list of files to delete, which fails when it is due or gone: the file may
/// then have been deleted.
async fn keep(db: &mut PgConnection, key: &str) -> Result<()> {
    let done = sqlx::query!(
        "DELETE FROM asset_trash WHERE key = $1 AND due_at > now()",
        key
    )
    .execute(db)
    .await?;
    if done.rows_affected() == 1 {
        Ok(())
    } else {
        Err(StoreError::Other(
            "the file's key is no longer listed".into(),
        ))
    }
}

/// Replaces the applied frames of `board`, whose row the caller has locked, by those of `resolved`.
pub(crate) async fn replace_frames(
    db: &mut PgConnection,
    board: Uuid,
    frames: &[(FramesRow, bool)],
) -> Result<()> {
    let names: Vec<String> = frames.iter().map(|(f, _)| f.name.clone()).collect();
    let assets: Vec<Uuid> = frames.iter().map(|(f, _)| f.asset).collect();
    let missing = sqlx::query_scalar!(
        r#"SELECT count(*) AS "count!" FROM unnest($2::uuid[]) AS named(id)
           WHERE NOT EXISTS (SELECT 1 FROM assets WHERE assets.id = named.id AND board_id = $1)"#,
        board,
        &assets
    )
    .fetch_one(&mut *db)
    .await?;
    if missing > 0 {
        return Err(StoreError::AssetMissing);
    }
    sqlx::query!(
        "DELETE FROM applied_frames WHERE board_id = $1 AND name <> ALL($2)",
        board,
        &names
    )
    .execute(&mut *db)
    .await?;
    for (position, (f, made)) in frames.iter().enumerate() {
        let position = i32::try_from(position).unwrap_or(i32::MAX);
        let kept = sqlx::query!(
            "UPDATE applied_frames SET position = $3 WHERE board_id = $1 AND name = $2",
            board,
            f.name,
            position
        )
        .execute(&mut *db)
        .await?
        .rows_affected();
        if kept == 1 {
            // Another apply recorded these frames first; a file made here stays listed.
            continue;
        }
        if !made {
            return Err(StoreError::FramesGone);
        }
        keep(&mut *db, &f.key).await?;
        sqlx::query!(
            "INSERT INTO applied_frames
                 (board_id, name, asset_id, width, height, frames, bytes, sha256, key, position)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
            board,
            f.name,
            f.asset,
            i32::from(f.width),
            i32::from(f.height),
            i32::from(f.frames),
            i32::try_from(f.bytes).unwrap_or(i32::MAX),
            f.sha256.as_slice(),
            f.key,
            position
        )
        .execute(&mut *db)
        .await?;
    }
    Ok(())
}

/// Exclusive claim on a due trash key. Registration cannot race deletion: its `keep` must
/// acquire this same row lock. Dropping the claim leaves the key queued for another sweep.
pub struct TrashClaim {
    key: String,
    tx: Transaction<'static, Postgres>,
}

impl TrashClaim {
    /// The file this claim authorizes deleting.
    #[must_use]
    pub fn key(&self) -> &str {
        &self.key
    }

    /// Acknowledges a successful deletion in the claiming transaction.
    ///
    /// # Errors
    /// The database's failure; in that case deletion remains safe to retry.
    pub async fn acknowledge(mut self) -> Result<()> {
        sqlx::query!("DELETE FROM asset_trash WHERE key = $1", self.key)
            .execute(&mut *self.tx)
            .await?;
        self.tx.commit().await?;
        Ok(())
    }
}

impl Store {
    /// Expedites only keys still listed. A recording transaction removes its reservation, so an
    /// ambiguous commit error can never authorize deleting a successfully recorded file.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn expedite_keys(&self, keys: &[String]) -> Result<()> {
        sqlx::query!(
            "UPDATE asset_trash SET due_at = now() WHERE key = ANY($1)",
            keys
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// Claims a due key without waiting on another deleter or a recording transaction.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn claim_trash(&self, key: &str) -> Result<Option<TrashClaim>> {
        let mut tx = self.pool.begin().await?;
        let key = sqlx::query_scalar!(
            "SELECT key FROM asset_trash WHERE key = $1 AND due_at <= now() FOR UPDATE SKIP LOCKED",
            key
        )
        .fetch_optional(&mut *tx)
        .await?;
        Ok(key.map(|key| TrashClaim { key, tx }))
    }

    /// Due files belonging to exactly these boards, not an instance-wide backlog.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn due_board_keys(&self, boards: &[Uuid]) -> Result<Vec<String>> {
        let prefixes: Vec<String> = boards.iter().map(|b| format!("boards/{b}/%")).collect();
        Ok(sqlx::query_scalar!(
            "SELECT key FROM asset_trash WHERE due_at <= now() AND key LIKE ANY($1) ORDER BY key",
            &prefixes
        )
        .fetch_all(&self.pool)
        .await?)
    }

    /// Lists `key` as a file to delete in an hour: called before the file is written, so that a
    /// write that never finishes leaves no file unlisted.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn list_key(&self, key: &str) -> Result<()> {
        sqlx::query!(
            "INSERT INTO asset_trash (key, due_at) VALUES ($1, now() + interval '1 hour')",
            key
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The keys whose files are to be deleted now.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn due_keys(&self) -> Result<Vec<String>> {
        Ok(
            sqlx::query_scalar!("SELECT key FROM asset_trash WHERE due_at <= now() ORDER BY key")
                .fetch_all(&self.pool)
                .await?,
        )
    }

    /// Removes a key from the list, its file being deleted.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn unlist_key(&self, key: &str) -> Result<()> {
        sqlx::query!("DELETE FROM asset_trash WHERE key = $1", key)
            .execute(&self.pool)
            .await?;
        Ok(())
    }

    /// Records an upload, the board's limits decided with its row locked, so that two uploads
    /// cannot both pass them.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::LibraryFull`], or the database's failure.
    pub async fn add_asset(&self, asset: &NewAsset) -> Result<AssetRow> {
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!(
            "SELECT id FROM boards WHERE id = $1 FOR UPDATE",
            asset.board
        )
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(StoreError::NotFound)?;
        let held = sqlx::query!(
            r#"SELECT count(*) AS "count!", COALESCE(sum(file_bytes), 0)::bigint AS "bytes!"
               FROM assets WHERE board_id = $1"#,
            asset.board
        )
        .fetch_one(&mut *tx)
        .await?;
        let file_bytes = i64::try_from(asset.file_bytes).unwrap_or(i64::MAX);
        if held.count >= MAX_ASSETS || held.bytes.saturating_add(file_bytes) > MAX_LIBRARY_BYTES {
            return Err(StoreError::LibraryFull);
        }
        keep(&mut tx, &asset.key).await?;
        let id = Uuid::new_v4();
        let created_at = sqlx::query_scalar!(
            "INSERT INTO assets
                 (id, board_id, name, width, height, frames, delays_ms, file_bytes, key)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING created_at",
            id,
            asset.board,
            asset.name,
            i32::from(asset.width),
            i32::from(asset.height),
            i32::from(asset.frames),
            Json(&asset.delays_ms) as _,
            file_bytes,
            asset.key
        )
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(AssetRow {
            id,
            name: asset.name.clone(),
            width: asset.width,
            height: asset.height,
            frames: asset.frames,
            delays_ms: asset.delays_ms.clone(),
            key: asset.key.clone(),
            file_bytes: asset.file_bytes,
            created_at,
            applied: false,
        })
    }

    /// A board's uploads, by name, then by creation.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn assets(&self, board: Uuid) -> Result<Vec<AssetRow>> {
        let rows = sqlx::query!(
            r#"SELECT id, name, width, height, frames, delays_ms AS "delays_ms: Json<Vec<u16>>",
                      key, file_bytes, created_at,
                      EXISTS (SELECT 1 FROM applied_frames f
                              WHERE f.board_id = a.board_id AND f.asset_id = a.id) AS "applied!"
               FROM assets a WHERE board_id = $1 ORDER BY name, created_at, id"#,
            board
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| AssetRow {
                id: r.id,
                name: r.name,
                width: side(r.width),
                height: side(r.height),
                frames: side(r.frames),
                delays_ms: r.delays_ms.0,
                key: r.key,
                file_bytes: u64::try_from(r.file_bytes).unwrap_or(0),
                created_at: r.created_at,
                applied: r.applied,
            })
            .collect())
    }

    /// Deletes an upload, unless the applied screen names it.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] (also for an upload of another board), [`StoreError::InUse`], or
    /// the database's failure.
    pub async fn delete_asset(&self, board: Uuid, asset: Uuid) -> Result<()> {
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1 FOR UPDATE", board)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::NotFound)?;
        let used = sqlx::query_scalar!(
            r#"SELECT EXISTS (SELECT 1 FROM applied_frames
                              WHERE board_id = $1 AND asset_id = $2) AS "used!""#,
            board,
            asset
        )
        .fetch_one(&mut *tx)
        .await?;
        if used {
            return Err(StoreError::InUse);
        }
        let done = sqlx::query!(
            "DELETE FROM assets WHERE id = $1 AND board_id = $2",
            asset,
            board
        )
        .execute(&mut *tx)
        .await?;
        if done.rows_affected() == 0 {
            return Err(StoreError::NotFound);
        }
        tx.commit().await?;
        Ok(())
    }

    /// The applied frames of a board, in the order the screen names them.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn applied_frames(&self, board: Uuid) -> Result<Vec<FramesRow>> {
        let mut db = self.pool.acquire().await?;
        frames_of(&mut db, board).await
    }

    /// The applied frames of that name of the board with `key`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn frames_by_key(&self, key: &BoardKey, name: &str) -> Result<Option<FramesRow>> {
        let row = sqlx::query!(
            "SELECT f.name, f.asset_id, f.width, f.height, f.frames, f.bytes, f.sha256, f.key
             FROM applied_frames f JOIN boards b ON b.id = f.board_id
             WHERE b.public_key = $1 AND f.name = $2",
            key.as_slice(),
            name
        )
        .fetch_optional(&self.pool)
        .await?;
        Ok(row.map(|r| frames_row!(r)))
    }
}

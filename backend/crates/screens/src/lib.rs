//! The screen store (spec 217 AC-1 to AC-4): boards, their screens and each board's applied
//! screen, in Postgres through sqlx's compile-time checked queries. It owns every SQL statement
//! and migration of the backend.
//!
//! A board is its key (spec 232): it is made unclaimed by its first hello, claimed into an account
//! by a code, and released by a factory reset. Every board read the API makes is scoped to an
//! account. Accounts and their sessions are in the `accounts` module (spec 231).

use std::time::Duration;

mod accounts;
mod assets;
pub use accounts::{AccountRow, AttemptRow, LinkOutcome, SessionRow, Swept};
pub use assets::{
    AssetListRow, AssetRow, FramesRow, FramesWrite, MAX_UPLOAD_BYTES, MAX_UPLOADS, NewAsset,
    ResolvedApplied,
};

use panelator_wire::{Panel, ScreenConfig};
use sqlx::encode::IsNull;
use sqlx::postgres::{PgArgumentBuffer, PgPool, PgPoolOptions, PgTypeInfo};
use sqlx::types::Json;
use sqlx::{Encode, Postgres, Type};
use time::OffsetDateTime;
use uuid::Uuid;

/// The store's migrations, embedded in the binary.
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("./migrations");

/// A config bound to a `json` parameter. sqlx declares `Json<T>` as `jsonb`, whose input refuses
/// U+0000 (spec 392), so the store declares the parameter as `json` and encodes it as sqlx's
/// `Json` does.
pub(crate) struct JsonParam<'a>(pub(crate) &'a ScreenConfig);

impl Type<Postgres> for JsonParam<'_> {
    fn type_info() -> PgTypeInfo {
        PgTypeInfo::with_name("json")
    }
}

impl Encode<'_, Postgres> for JsonParam<'_> {
    fn encode_by_ref(
        &self,
        buf: &mut PgArgumentBuffer,
    ) -> std::result::Result<IsNull, sqlx::error::BoxDynError> {
        Json(self.0).encode_by_ref(buf)
    }
}

/// A board's key: the 65 bytes of its SEC1 uncompressed P-256 point.
pub type BoardKey = [u8; 65];

fn key_of(bytes: Vec<u8>) -> BoardKey {
    bytes.try_into().unwrap_or([0; 65])
}

/// What a hello finds (spec 232 AC-5).
#[derive(Clone, Debug, PartialEq)]
pub enum HelloOutcome {
    /// The key was released.
    Released,
    /// The board the key stands for, made unclaimed when the key was new.
    Board {
        /// Its id.
        id: Uuid,
        /// Its name when claimed.
        name: Option<String>,
        /// Its applied config, resolved, with the frames it names.
        applied: Option<ResolvedApplied>,
        /// Its timezone, `UTC` until set (spec 233).
        timezone: String,
    },
}

/// The most screens a board holds (AC-16).
pub const MAX_SCREENS: i64 = 32;

/// Why a store operation failed.
#[derive(Debug)]
pub enum StoreError {
    /// The board or the screen does not exist (or the screen is not the board's).
    NotFound,
    /// The screen is at another revision, given here.
    Stale(u32),
    /// Another screen of the board holds the name.
    NameTaken,
    /// The board holds [`MAX_SCREENS`] screens already.
    TooMany,
    /// The board's panel is no longer the one the screen was checked against.
    PanelChanged,
    /// The board holds as many uploads, or as many bytes of them, as it may (spec 349 AC-8).
    LibraryFull,
    /// The applied screen names the upload.
    InUse,
    /// An upload an apply names is gone, given here.
    AssetGone(Uuid),
    /// Frames an apply meant to keep are no longer the board's applied frames.
    FramesChanged,
    /// The database cannot be reached; nothing was changed.
    Unavailable(String),
    /// Any other database failure.
    Other(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotFound => f.write_str("not found"),
            Self::Stale(r) => write!(f, "stale: the current revision is {r}"),
            Self::NameTaken => f.write_str("another screen of the board has that name"),
            Self::TooMany => write!(f, "a board holds at most {MAX_SCREENS} screens"),
            Self::PanelChanged => f.write_str("the board's panel changed"),
            Self::LibraryFull => f.write_str("the board's asset library is full"),
            Self::InUse => f.write_str("the applied screen names the asset"),
            Self::AssetGone(id) => write!(f, "the asset {id} is gone"),
            Self::FramesChanged => f.write_str("the applied frames changed"),
            Self::Unavailable(e) => write!(f, "the database cannot be reached: {e}"),
            Self::Other(e) => write!(f, "database error: {e}"),
        }
    }
}

impl std::error::Error for StoreError {}

impl From<sqlx::Error> for StoreError {
    fn from(e: sqlx::Error) -> Self {
        match &e {
            sqlx::Error::Database(db) if db.is_unique_violation() => Self::NameTaken,
            sqlx::Error::Io(_)
            | sqlx::Error::Tls(_)
            | sqlx::Error::PoolTimedOut
            | sqlx::Error::PoolClosed
            | sqlx::Error::WorkerCrashed => Self::Unavailable(e.to_string()),
            _ => Self::Other(e.to_string()),
        }
    }
}

type Result<T> = std::result::Result<T, StoreError>;

/// A board as the store holds it.
#[derive(Clone, Debug, PartialEq)]
pub struct BoardRow {
    /// Its id.
    pub id: Uuid,
    /// Its key.
    pub public_key: BoardKey,
    /// The name its account gave it at its claim.
    pub name: String,
    /// The firmware version of its latest hello.
    pub firmware_version: String,
    /// The panel of its latest hello.
    pub panel: Panel,
    /// When it first said hello.
    pub created_at: OffsetDateTime,
    /// When it last said hello.
    pub last_hello_at: OffsetDateTime,
    /// When its applied screen was applied, `None` when it has none.
    pub applied_at: Option<OffsetDateTime>,
    /// The id of its applied screen, `None` when it has none or that screen was deleted.
    pub applied_screen_id: Option<Uuid>,
}

/// A screen without its config.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ScreenSummaryRow {
    /// Its id.
    pub id: Uuid,
    /// Its name.
    pub name: String,
    /// Its revision.
    pub revision: u32,
    /// When it was last written.
    pub updated_at: OffsetDateTime,
}

/// A screen.
#[derive(Clone, Debug, PartialEq)]
pub struct ScreenRow {
    /// Its id.
    pub id: Uuid,
    /// The board's id.
    pub board_id: Uuid,
    /// Its name.
    pub name: String,
    /// Its revision.
    pub revision: u32,
    /// Its config.
    pub config: ScreenConfig,
    /// When it was created.
    pub created_at: OffsetDateTime,
    /// When it was last written.
    pub updated_at: OffsetDateTime,
}

/// A board's applied screen: the copy of a screen's config taken when it was applied.
#[derive(Clone, Debug, PartialEq)]
pub struct AppliedRow {
    /// The screen it was copied from, `None` when that screen was deleted since.
    pub screen_id: Option<Uuid>,
    /// When it was applied.
    pub applied_at: OffsetDateTime,
    /// The config as it was applied.
    pub config: ScreenConfig,
}

fn side(v: i32) -> u16 {
    u16::try_from(v).unwrap_or(0)
}

fn revision(v: i32) -> u32 {
    u32::try_from(v).unwrap_or(0)
}

fn to_i32(v: u32) -> i32 {
    i32::try_from(v).unwrap_or(i32::MAX)
}

/// The store: a pool of connections to Postgres.
#[derive(Clone, Debug)]
pub struct Store {
    pool: PgPool,
    fail_after_commit: std::sync::Arc<std::sync::atomic::AtomicBool>,
}

impl Store {
    fn new(pool: PgPool) -> Self {
        Self {
            pool,
            fail_after_commit: std::sync::Arc::default(),
        }
    }

    /// A hook for tests: while on, the recording transactions of an upload and of an apply report
    /// an error after their commit succeeded, as a lost connection would (spec 349 AC-7).
    pub fn fail_after_commit(&self, on: bool) {
        self.fail_after_commit
            .store(on, std::sync::atomic::Ordering::SeqCst);
    }

    fn commit_error(&self) -> Result<()> {
        if self
            .fail_after_commit
            .load(std::sync::atomic::Ordering::SeqCst)
        {
            return Err(StoreError::Other("injected error after the commit".into()));
        }
        Ok(())
    }

    /// Connects to `url`, waiting up to `wait` for the database to accept connections.
    ///
    /// # Errors
    /// The last connection error once `wait` has passed, or an invalid URL at once.
    pub async fn connect(url: &str, wait: Duration) -> Result<Self> {
        let deadline = tokio::time::Instant::now() + wait;
        loop {
            let attempt = PgPoolOptions::new()
                .max_connections(16)
                .acquire_timeout(Duration::from_secs(5))
                .connect(url)
                .await;
            match attempt {
                Ok(pool) => return Ok(Self::new(pool)),
                Err(sqlx::Error::Configuration(e)) => {
                    return Err(StoreError::Other(format!("invalid database URL: {e}")));
                }
                Err(e) if tokio::time::Instant::now() >= deadline => return Err(e.into()),
                Err(_) => tokio::time::sleep(Duration::from_millis(250)).await,
            }
        }
    }

    /// A store over an existing pool (the tests' database).
    #[must_use]
    pub fn from_pool(pool: PgPool) -> Self {
        Self::new(pool)
    }

    /// Runs the migrations.
    ///
    /// # Errors
    /// The migration's failure.
    pub async fn migrate(&self) -> std::result::Result<(), sqlx::migrate::MigrateError> {
        MIGRATOR.run(&self.pool).await
    }

    /// Answers when the database answers a query.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn health(&self) -> Result<()> {
        sqlx::query_scalar!("SELECT 1 AS \"one!\"")
            .fetch_one(&self.pool)
            .await?;
        Ok(())
    }

    /// Records a board's hello under `key`, making an unclaimed board when the key is new, unless
    /// the key is released (spec 232 AC-5).
    ///
    /// # Errors
    /// The database's failure.
    pub async fn hello(
        &self,
        key: &BoardKey,
        firmware_version: &str,
        panel: &Panel,
    ) -> Result<HelloOutcome> {
        // One transaction: the upsert takes the board's row, so an apply cannot commit between the
        // resolved config's read and the frames' (AC-16).
        let mut tx = self.pool.begin().await?;
        let row = sqlx::query!(
            r#"INSERT INTO boards (id, public_key, firmware_version, width, height)
               SELECT $1, $2, $3, $4, $5
               WHERE NOT EXISTS (SELECT 1 FROM released_keys WHERE public_key = $2)
               ON CONFLICT (public_key) DO UPDATE
                 SET firmware_version = EXCLUDED.firmware_version,
                     width = EXCLUDED.width, height = EXCLUDED.height, last_hello_at = now()
               RETURNING id, name, timezone, applied_config AS "applied_config: Json<ScreenConfig>",
                         applied_resolved AS "applied_resolved: Json<ScreenConfig>""#,
            Uuid::new_v4(),
            key.as_slice(),
            firmware_version,
            i32::from(panel.width),
            i32::from(panel.height),
        )
        .fetch_optional(&mut *tx)
        .await?;
        let outcome = match row {
            None => HelloOutcome::Released,
            Some(r) => {
                let applied = match r.applied_resolved.or(r.applied_config) {
                    Some(config) => Some(ResolvedApplied {
                        config: config.0,
                        frames: Self::applied_frames_on(&mut tx, r.id).await?,
                    }),
                    None => None,
                };
                HelloOutcome::Board {
                    id: r.id,
                    name: r.name,
                    applied,
                    timezone: r.timezone,
                }
            }
        };
        tx.commit().await?;
        Ok(outcome)
    }

    /// The timezone of the board with `key`, `UTC` until set.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] when no board has the key, or the database's failure.
    pub async fn timezone_by_key(&self, key: &BoardKey) -> Result<String> {
        sqlx::query_scalar!(
            "SELECT timezone FROM boards WHERE public_key = $1",
            key.as_slice()
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)
    }

    /// The timezone of `account`'s board `id`.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] when the board does not exist or is another account's, or the
    /// database's failure.
    pub async fn board_timezone(&self, account: Uuid, id: Uuid) -> Result<String> {
        sqlx::query_scalar!(
            "SELECT timezone FROM boards WHERE id = $1 AND account_id = $2",
            id,
            account
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)
    }

    /// Sets the timezone of `account`'s board `id` and returns the board's key. The caller has
    /// checked the name against the tz database.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] when the board does not exist or is another account's, or the
    /// database's failure.
    pub async fn set_board_timezone(
        &self,
        account: Uuid,
        id: Uuid,
        timezone: &str,
    ) -> Result<BoardKey> {
        let key = sqlx::query_scalar!(
            "UPDATE boards SET timezone = $3 WHERE id = $1 AND account_id = $2 RETURNING public_key",
            id,
            account,
            timezone
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)?;
        Ok(key_of(key))
    }

    /// Records that the released `key` was sent `factory_reset`.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn reset_sent(&self, key: &BoardKey) -> Result<()> {
        sqlx::query!(
            "UPDATE released_keys SET reset_sent_at = now() WHERE public_key = $1",
            key.as_slice()
        )
        .execute(&self.pool)
        .await?;
        Ok(())
    }

    /// The resolved applied config of the board with `key` and the frames it names, `None` when
    /// it has none or does not exist.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn applied_by_key(&self, key: &BoardKey) -> Result<Option<ResolvedApplied>> {
        // One snapshot for the config and its frames (AC-16).
        let mut tx = self.pool.begin().await?;
        sqlx::query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            .execute(&mut *tx)
            .await?;
        let row = sqlx::query!(
            r#"SELECT id, applied_config AS "applied_config: Json<ScreenConfig>",
                      applied_resolved AS "applied_resolved: Json<ScreenConfig>"
               FROM boards WHERE public_key = $1"#,
            key.as_slice()
        )
        .fetch_optional(&mut *tx)
        .await?;
        let Some(r) = row else {
            return Ok(None);
        };
        match r.applied_resolved.or(r.applied_config) {
            Some(config) => Ok(Some(ResolvedApplied {
                config: config.0,
                frames: Self::applied_frames_on(&mut tx, r.id).await?,
            })),
            None => Ok(None),
        }
    }

    /// Claims the unclaimed board with `key` for `account` under `name`, in one statement that
    /// holds only while the board has no account (spec 232 AC-8).
    ///
    /// # Errors
    /// [`StoreError::NotFound`] when the board is gone or already claimed,
    /// [`StoreError::NameTaken`] when another board of the account has the name, or the
    /// database's failure.
    pub async fn claim(&self, account: Uuid, key: &BoardKey, name: &str) -> Result<BoardRow> {
        let r = sqlx::query!(
            "UPDATE boards SET account_id = $1, name = $2, claimed_at = now()
             WHERE public_key = $3 AND account_id IS NULL
             RETURNING id, public_key, name AS \"name!\", firmware_version, width, height,
                       created_at, last_hello_at, applied_at, applied_screen_id",
            account,
            name,
            key.as_slice()
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)?;
        Ok(BoardRow {
            id: r.id,
            public_key: key_of(r.public_key),
            name: r.name,
            firmware_version: r.firmware_version,
            panel: Panel {
                width: side(r.width),
                height: side(r.height),
            },
            created_at: r.created_at,
            last_hello_at: r.last_hello_at,
            applied_at: r.applied_at,
            applied_screen_id: r.applied_screen_id,
        })
    }

    /// Releases the board `board` of `account`: its key goes into `released_keys` and its row,
    /// screens and applied screen are deleted, in one transaction (spec 232 AC-10). Returns the key.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] for a board the account does not own, or the database's failure.
    pub async fn release(&self, account: Uuid, board: Uuid) -> Result<BoardKey> {
        self.release_with_keys(account, board)
            .await
            .map(|(key, _)| key)
    }

    /// [`Store::release`], also giving the storage keys of the board's uploads and frames, made due
    /// by the same transaction (spec 349 AC-19).
    ///
    /// # Errors
    /// [`StoreError::NotFound`] for a board the account does not own, or the database's failure.
    pub async fn release_with_keys(
        &self,
        account: Uuid,
        board: Uuid,
    ) -> Result<(BoardKey, Vec<String>)> {
        let mut tx = self.pool.begin().await?;
        let key = sqlx::query_scalar!(
            "DELETE FROM boards WHERE id = $1 AND account_id = $2 RETURNING public_key",
            board,
            account
        )
        .fetch_optional(&mut *tx)
        .await?
        .ok_or(StoreError::NotFound)?;
        sqlx::query!(
            "INSERT INTO released_keys (public_key) VALUES ($1) ON CONFLICT (public_key) DO NOTHING",
            key
        )
        .execute(&mut *tx)
        .await?;
        let keys = assets::own_keys(&mut tx).await?;
        tx.commit().await?;
        Ok((key_of(key), keys))
    }

    /// The boards of `account`, ordered by name.
    ///
    /// # Errors
    /// The database's failure.
    pub async fn boards(&self, account: Uuid) -> Result<Vec<BoardRow>> {
        let rows = sqlx::query!(
            "SELECT id, public_key, name AS \"name!\", firmware_version, width, height, created_at,
                    last_hello_at, applied_at, applied_screen_id
             FROM boards WHERE account_id = $1 ORDER BY name",
            account
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| BoardRow {
                id: r.id,
                public_key: key_of(r.public_key),
                name: r.name,
                firmware_version: r.firmware_version,
                panel: Panel {
                    width: side(r.width),
                    height: side(r.height),
                },
                created_at: r.created_at,
                last_hello_at: r.last_hello_at,
                applied_at: r.applied_at,
                applied_screen_id: r.applied_screen_id,
            })
            .collect())
    }

    /// One board of `account`.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] for a board the account does not own (unclaimed, another
    /// account's or unknown), or the database's failure.
    pub async fn board(&self, account: Uuid, id: Uuid) -> Result<BoardRow> {
        let r = sqlx::query!(
            "SELECT id, public_key, name AS \"name!\", firmware_version, width, height, created_at,
                    last_hello_at, applied_at, applied_screen_id
             FROM boards WHERE id = $1 AND account_id = $2",
            id,
            account
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)?;
        Ok(BoardRow {
            id: r.id,
            public_key: key_of(r.public_key),
            name: r.name,
            firmware_version: r.firmware_version,
            panel: Panel {
                width: side(r.width),
                height: side(r.height),
            },
            created_at: r.created_at,
            last_hello_at: r.last_hello_at,
            applied_at: r.applied_at,
            applied_screen_id: r.applied_screen_id,
        })
    }

    /// A board's screens, ordered by name.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] for an unknown board, or the database's failure.
    pub async fn screens(&self, board: Uuid) -> Result<Vec<ScreenSummaryRow>> {
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1", board)
            .fetch_optional(&self.pool)
            .await?
            .ok_or(StoreError::NotFound)?;
        let rows = sqlx::query!(
            "SELECT id, name, revision, updated_at FROM screens WHERE board_id = $1 ORDER BY name",
            board
        )
        .fetch_all(&self.pool)
        .await?;
        Ok(rows
            .into_iter()
            .map(|r| ScreenSummaryRow {
                id: r.id,
                name: r.name,
                revision: revision(r.revision),
                updated_at: r.updated_at,
            })
            .collect())
    }

    /// Creates a screen at revision 1. The count of the board's screens is decided with the
    /// board's row locked, so two creations cannot both pass the limit.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::TooMany`], [`StoreError::NameTaken`], or the
    /// database's failure.
    pub async fn create_screen(
        &self,
        board: Uuid,
        name: &str,
        config: &ScreenConfig,
    ) -> Result<ScreenRow> {
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1 FOR UPDATE", board)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::NotFound)?;
        let count = sqlx::query_scalar!(
            r#"SELECT count(*) AS "count!" FROM screens WHERE board_id = $1"#,
            board
        )
        .fetch_one(&mut *tx)
        .await?;
        if count >= MAX_SCREENS {
            return Err(StoreError::TooMany);
        }
        let r = sqlx::query!(
            r#"INSERT INTO screens (id, board_id, name, config) VALUES ($1, $2, $3, $4)
               RETURNING id, board_id, name, revision, config AS "config: Json<ScreenConfig>",
                         created_at, updated_at"#,
            Uuid::new_v4(),
            board,
            name,
            JsonParam(config) as _,
        )
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        Ok(ScreenRow {
            id: r.id,
            board_id: r.board_id,
            name: r.name,
            revision: revision(r.revision),
            config: r.config.0,
            created_at: r.created_at,
            updated_at: r.updated_at,
        })
    }

    /// A screen of a board.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] (also for a screen of another board), or the database's failure.
    pub async fn screen(&self, board: Uuid, screen: Uuid) -> Result<ScreenRow> {
        let r = sqlx::query!(
            r#"SELECT id, board_id, name, revision, config AS "config: Json<ScreenConfig>",
                      created_at, updated_at
               FROM screens WHERE id = $1 AND board_id = $2"#,
            screen,
            board
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)?;
        Ok(ScreenRow {
            id: r.id,
            board_id: r.board_id,
            name: r.name,
            revision: revision(r.revision),
            config: r.config.0,
            created_at: r.created_at,
            updated_at: r.updated_at,
        })
    }

    async fn current_revision(&self, board: Uuid, screen: Uuid) -> Result<u32> {
        sqlx::query_scalar!(
            "SELECT revision FROM screens WHERE id = $1 AND board_id = $2",
            screen,
            board
        )
        .fetch_optional(&self.pool)
        .await?
        .map(revision)
        .ok_or(StoreError::NotFound)
    }

    /// Replaces a screen's name and config when it is at `expected`, in one conditional
    /// statement, so of two writers who read the same revision exactly one wins.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::Stale`], [`StoreError::NameTaken`], or the
    /// database's failure.
    pub async fn replace_screen(
        &self,
        board: Uuid,
        screen: Uuid,
        expected: u32,
        name: &str,
        config: &ScreenConfig,
    ) -> Result<ScreenRow> {
        let r = sqlx::query!(
            r#"UPDATE screens
               SET name = $4, config = $5, revision = revision + 1, updated_at = now()
               WHERE id = $1 AND board_id = $2 AND revision = $3
               RETURNING id, board_id, name, revision, config AS "config: Json<ScreenConfig>",
                         created_at, updated_at"#,
            screen,
            board,
            to_i32(expected),
            name,
            JsonParam(config) as _,
        )
        .fetch_optional(&self.pool)
        .await?;
        match r {
            Some(r) => Ok(ScreenRow {
                id: r.id,
                board_id: r.board_id,
                name: r.name,
                revision: revision(r.revision),
                config: r.config.0,
                created_at: r.created_at,
                updated_at: r.updated_at,
            }),
            None => Err(StoreError::Stale(
                self.current_revision(board, screen).await?,
            )),
        }
    }

    /// Deletes a screen. The board keeps its applied config; `applied_screen_id` becomes null.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], or the database's failure.
    pub async fn delete_screen(&self, board: Uuid, screen: Uuid) -> Result<()> {
        // The board's row first: the foreign key clears the applied screen on it (spec 349 AC-15).
        let mut tx = self.pool.begin().await?;
        sqlx::query_scalar!("SELECT id FROM boards WHERE id = $1 FOR UPDATE", board)
            .fetch_optional(&mut *tx)
            .await?
            .ok_or(StoreError::NotFound)?;
        let done = sqlx::query!(
            "DELETE FROM screens WHERE id = $1 AND board_id = $2",
            screen,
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

    /// Applies a screen: locks the screen against concurrent edits, then in the same transaction
    /// copies its config, the time and its id into the board, only when it is at `expected` and the board still has
    /// `panel`, the one the config was checked against. Returns the time of the apply.
    ///
    /// # Errors
    /// [`StoreError::NotFound`], [`StoreError::Stale`], [`StoreError::PanelChanged`], or the
    /// database's failure.
    pub async fn apply(
        &self,
        board: Uuid,
        screen: Uuid,
        expected: u32,
        panel: &Panel,
    ) -> Result<OffsetDateTime> {
        let config = self.screen(board, screen).await?.config;
        self.apply_resolved(board, screen, expected, panel, &config, &[])
            .await
            .map(|(at, _)| at)
    }

    /// A board's applied screen, `None` when it has none.
    ///
    /// # Errors
    /// [`StoreError::NotFound`] for an unknown board, or the database's failure.
    pub async fn applied(&self, board: Uuid) -> Result<Option<AppliedRow>> {
        let r = sqlx::query!(
            r#"SELECT applied_config AS "applied_config: Json<ScreenConfig>", applied_at,
                      applied_screen_id
               FROM boards WHERE id = $1"#,
            board
        )
        .fetch_optional(&self.pool)
        .await?
        .ok_or(StoreError::NotFound)?;
        Ok(match (r.applied_config, r.applied_at) {
            (Some(config), Some(applied_at)) => Some(AppliedRow {
                screen_id: r.applied_screen_id,
                applied_at,
                config: config.0,
            }),
            _ => None,
        })
    }
}

use std::path::Path;
use std::time::Duration;

use rusqlite::{Connection, TransactionBehavior};

use crate::error::{RepoError, RepoResult};
use crate::usage_migration::archive_legacy;

const VERSION: u32 = 20;
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);
const CUTOVER: &str = include_str!("../migrations/0020_org.sql");

pub fn open_and_migrate(path: &Path) -> RepoResult<Connection> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let mut conn = Connection::open(path)?;
    conn.busy_timeout(BUSY_TIMEOUT)?;
    quick_check(&conn)?;
    let found = schema_version(&conn)?;
    if found > VERSION {
        return Err(RepoError::SchemaVersionMismatch {
            found,
            expected: VERSION,
        });
    }
    if found < VERSION {
        let has_tables: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%')",
            [],
            |row| row.get(0),
        )?;
        if has_tables {
            crate::backup::snapshot(
                &conn,
                &crate::backup::backups_dir_for(path),
                crate::backup::PREFIX_PRE_MIGRATE,
            )?;
        }
        cutover(&mut conn)?;
    }
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(conn)
}

fn schema_version(conn: &Connection) -> RepoResult<u32> {
    Ok(conn.pragma_query_value(None, "user_version", |row| row.get(0))?)
}

fn cutover(conn: &mut Connection) -> RepoResult<()> {
    conn.pragma_update(None, "foreign_keys", "OFF")?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let found = schema_version(&tx)?;
    if found > VERSION {
        return Err(RepoError::SchemaVersionMismatch {
            found,
            expected: VERSION,
        });
    }
    if found < VERSION {
        archive_legacy(&tx)?;
        tx.execute_batch(CUTOVER)?;
        let violations: bool = tx.query_row(
            "SELECT EXISTS(SELECT 1 FROM pragma_foreign_key_check)",
            [],
            |row| row.get(0),
        )?;
        if violations {
            return Err(RepoError::Other(
                "organization migration left foreign key violations".into(),
            ));
        }
        tx.pragma_update(None, "user_version", VERSION)?;
    }
    tx.commit()?;
    log::info!("organization database schema v{VERSION} ready");
    Ok(())
}

#[cfg(test)]
pub fn open_in_memory() -> RepoResult<Connection> {
    let mut conn = Connection::open_in_memory()?;
    cutover(&mut conn)?;
    Ok(conn)
}

/// `PRAGMA quick_check`: the cheap half of `integrity_check` — it verifies page
/// and b-tree structure but skips the index-content cross-check, which is what
/// keeps it fast enough to sit on the startup path of every launch.
///
/// A healthy database answers with the single row `ok`. Anything else (rows
/// describing damage, or a statement that fails with a corruption code because
/// the file is too broken to even walk) becomes
/// [`RepoError::IntegrityCheckFailed`]. Non-corruption errors are passed through
/// unchanged so a locked or busy database is not mislabelled as damaged.
fn quick_check(conn: &Connection) -> RepoResult<()> {
    // Cap the rows we pull: quick_check on a badly damaged file can emit one row
    // per broken page, and the detail string ends up in a dialog a human reads.
    const MAX_DETAIL_ROWS: usize = 5;

    let rows: Vec<String> = match conn.prepare("PRAGMA quick_check").and_then(|mut stmt| {
        stmt.query_map([], |row| row.get::<_, String>(0))?
            .collect::<rusqlite::Result<Vec<String>>>()
    }) {
        Ok(rows) => rows,
        Err(e) if is_corruption(&e) => {
            let detail = e.to_string();
            log::error!("quick_check could not run: {detail}");
            return Err(RepoError::IntegrityCheckFailed { detail });
        }
        Err(e) => return Err(e.into()),
    };

    if rows.first().is_some_and(|first| first == "ok") {
        return Ok(());
    }

    let detail = if rows.is_empty() {
        "quick_check returned no result".to_string()
    } else {
        rows.iter()
            .take(MAX_DETAIL_ROWS)
            .cloned()
            .collect::<Vec<_>>()
            .join("; ")
    };
    log::error!("quick_check failed: {detail}");
    Err(RepoError::IntegrityCheckFailed { detail })
}

/// Whether a rusqlite error means "this file is damaged" as opposed to "this
/// database is busy / locked / misused".
fn is_corruption(err: &rusqlite::Error) -> bool {
    use rusqlite::ffi::ErrorCode;
    matches!(
        err,
        rusqlite::Error::SqliteFailure(e, _)
            if matches!(e.code, ErrorCode::DatabaseCorrupt | ErrorCode::NotADatabase)
    )
}

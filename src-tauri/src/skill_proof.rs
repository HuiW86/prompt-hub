//! Local evidence that a catalog skill is installed on this machine (M-02 I-04).
//!
//! Reads only the skill roots the user listed in `skill-roots.json` in the app
//! data directory, and in each root only `<entry>/SKILL.md` one level down: no
//! recursive scan, nothing executed, nothing written, no network. Symbolic links
//! are followed only while they stay inside their root. What leaves this module
//! is names and versions; no filesystem path is returned to the webview.
//!
//! The matching against the catalog happens in `localProof`
//! (src/org/skill-policy.ts), so the app and its tests share one rule.

use std::fs::{self, File};
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// File in the app data directory that lists the skill roots to read.
pub const ROOTS_FILE: &str = "skill-roots.json";
/// At most this many roots are read.
const MAX_ROOTS: usize = 16;
/// At most this many entries are read in one root.
const MAX_ENTRIES: usize = 2000;
/// Only the head of a SKILL.md is read; the frontmatter must fit in it.
const MAX_SKILL_BYTES: u64 = 64 * 1024;

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
struct RootsConfig {
    roots: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Install {
    pub name: String,
    pub version: Option<String>,
    pub catalog_id: Option<String>,
}

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inventory {
    pub configured: bool,
    pub roots_readable: bool,
    pub installs: Vec<Install>,
    pub unreadable: Vec<String>,
    pub scope: String,
    pub checked_at_ms: u64,
    pub catalog_sync: Option<CatalogSync>,
}

fn epoch_ms(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Reads the configured roots. A missing file means no roots; a file that is
/// present but invalid is an error, so a typo never reads as "nothing installed".
pub fn configured_roots(data_dir: &Path) -> Result<Vec<PathBuf>, String> {
    let text = match fs::read_to_string(data_dir.join(ROOTS_FILE)) {
        Ok(text) => text,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("{ROOTS_FILE}: {e}")),
    };
    let config: RootsConfig =
        serde_json::from_str(&text).map_err(|e| format!("{ROOTS_FILE}: {e}"))?;
    if config.roots.len() > MAX_ROOTS {
        return Err(format!("{ROOTS_FILE}: at most {MAX_ROOTS} roots"));
    }
    let home = std::env::var_os("HOME").map(PathBuf::from);
    config
        .roots
        .iter()
        .map(|root| {
            let path = PathBuf::from(root);
            // A root must name a skills directory, never a whole disk or home.
            if !path.is_absolute()
                || path.parent().is_none()
                || home.as_deref() == Some(path.as_path())
                || path
                    .components()
                    .any(|c| matches!(c, std::path::Component::ParentDir))
            {
                return Err(format!(
                    "{ROOTS_FILE}: root must be an absolute skills directory"
                ));
            }
            Ok(path)
        })
        .collect()
}

/// Success receipt the sync side writes next to the checkout after a sync it
/// completed end to end (pull fast-forwarded, catalog generated and checked).
/// Sample: `{"schemaVersion":1,"revision":"<40 hex>","generation":"<64 hex>",
/// "syncedAtMs":1765600000000}`. A fetch time, a file mtime or the mere
/// presence of a checkout proves nothing; without this receipt the catalog is
/// stale.
pub const RECEIPT_FILE: &str = "org-sync.json";
/// Receipts and catalog files are read only up to this size.
const MAX_JSON_BYTES: u64 = 16 * 1024 * 1024;

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Receipt {
    schema_version: u32,
    revision: String,
    generation: String,
    synced_at_ms: u64,
}

#[derive(serde::Deserialize)]
struct Generation {
    generation: String,
}

/// What the receipt vouches for. The app compares `revision` with the
/// revision it read the catalog at; the generation is checked here.
#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogSync {
    pub revision: String,
    pub synced_at_ms: u64,
}

fn hex(value: &str, len: usize) -> bool {
    value.len() == len && value.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Opens `path` only when it is a regular file (never a FIFO or device, which
/// would block or stream) and reads at most `limit` bytes of it.
fn read_regular(path: &Path, limit: u64) -> std::io::Result<String> {
    String::from_utf8(read_regular_bytes(path, limit)?).map_err(|_| ErrorKind::InvalidData.into())
}

fn read_regular_bytes(path: &Path, limit: u64) -> std::io::Result<Vec<u8>> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(ErrorKind::InvalidInput.into());
    }
    let file = File::open(path)?;
    if !file.metadata()?.is_file() {
        return Err(ErrorKind::InvalidInput.into());
    }
    let mut bytes = Vec::new();
    file.take(limit).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// The first MAX_SKILL_BYTES of a SKILL.md. The cut may fall inside a
/// multi-byte character, so an incomplete last character is dropped; invalid
/// UTF-8 anywhere else is still an error.
fn read_skill_head(path: &Path) -> std::io::Result<String> {
    let mut bytes = read_regular_bytes(path, MAX_SKILL_BYTES)?;
    if bytes.len() as u64 == MAX_SKILL_BYTES {
        if let Err(e) = std::str::from_utf8(&bytes) {
            if e.error_len().is_none() {
                bytes.truncate(e.valid_up_to());
            }
        }
    }
    String::from_utf8(bytes).map_err(|_| ErrorKind::InvalidData.into())
}

/// The receipt, when it is valid, not from the future, and names the
/// generation of the catalog now on disk. Anything else is None.
pub fn catalog_sync(data_dir: &Path, org_root: &Path, now_ms: u64) -> Option<CatalogSync> {
    let receipt: Receipt =
        serde_json::from_str(&read_regular(&data_dir.join(RECEIPT_FILE), 4096).ok()?).ok()?;
    if receipt.schema_version != 1
        || !hex(&receipt.revision, 40)
        || !hex(&receipt.generation, 64)
        || receipt.synced_at_ms > now_ms
    {
        return None;
    }
    let skills = read_regular(
        &org_root.join("catalog").join("skills.json"),
        MAX_JSON_BYTES,
    )
    .ok()?;
    let on_disk: Generation = serde_json::from_str(&skills).ok()?;
    (on_disk.generation.eq_ignore_ascii_case(&receipt.generation)).then(|| CatalogSync {
        revision: receipt.revision.to_ascii_lowercase(),
        synced_at_ms: receipt.synced_at_ms,
    })
}

/// Resolves `path` and returns it only while it stays inside `root` (already
/// canonical). Errors other than "outside" are returned as I/O errors.
fn inside(root: &Path, path: &Path) -> std::io::Result<Option<PathBuf>> {
    let resolved = fs::canonicalize(path)?;
    Ok(resolved.starts_with(root).then_some(resolved))
}

enum Entry {
    Installed(Install),
    /// Not a skill directory (no SKILL.md, or a plain file).
    Skip,
    /// Exists but could not be read, or leaves its root.
    Unreadable,
}

fn read_entry(root: &Path, entry: &Path, dir_name: &str) -> Entry {
    let dir = match inside(root, entry) {
        Ok(Some(dir)) => dir,
        Ok(None) | Err(_) => return Entry::Unreadable,
    };
    if !dir.is_dir() {
        return Entry::Skip;
    }
    let skill = dir.join("SKILL.md");
    let file = match inside(root, &skill) {
        Ok(Some(file)) => file,
        Ok(None) => return Entry::Unreadable,
        Err(e) if e.kind() == ErrorKind::NotFound => return Entry::Skip,
        Err(_) => return Entry::Unreadable,
    };
    let Ok(head) = read_skill_head(&file) else {
        return Entry::Unreadable;
    };
    let front = frontmatter(&head);
    let name = front
        .name
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| dir_name.to_owned());
    Entry::Installed(Install {
        name,
        version: front.version.filter(|v| !v.is_empty()),
        catalog_id: front.catalog_id.filter(|id| !id.is_empty()),
    })
}

/// Reads the configured roots. Never fails as a whole: an unreadable root or
/// entry is reported, so the caller can withhold proof instead of guessing.
pub fn scan(roots: &[PathBuf], data_dir: &Path, org_root: &Path) -> Inventory {
    let mut installs = Vec::new();
    let mut unreadable = Vec::new();
    let mut roots_readable = true;
    let home = std::env::var_os("HOME").and_then(|h| fs::canonicalize(h).ok());
    for root in roots {
        // The configured root itself must be a real directory, not a link that
        // could be repointed at home or the whole disk.
        if !fs::symlink_metadata(root).is_ok_and(|m| m.is_dir()) {
            roots_readable = false;
            continue;
        }
        let Ok(root) = fs::canonicalize(root) else {
            roots_readable = false;
            continue;
        };
        if root.parent().is_none() || home.as_deref() == Some(root.as_path()) {
            roots_readable = false;
            continue;
        }
        let Ok(dir) = fs::read_dir(&root) else {
            roots_readable = false;
            continue;
        };
        for (count, item) in dir.enumerate() {
            if count >= MAX_ENTRIES {
                // An incomplete listing proves no absence.
                roots_readable = false;
                break;
            }
            let Ok(item) = item else {
                roots_readable = false;
                continue;
            };
            let Some(dir_name) = item.file_name().to_str().map(str::to_owned) else {
                continue;
            };
            if dir_name.starts_with('.') {
                continue;
            }
            match read_entry(&root, &item.path(), &dir_name) {
                Entry::Installed(install) => installs.push(install),
                Entry::Skip => {}
                Entry::Unreadable => unreadable.push(dir_name),
            }
        }
    }
    installs.sort_by(|a, b| a.name.cmp(&b.name).then(a.version.cmp(&b.version)));
    unreadable.sort();
    unreadable.dedup();
    let checked_at_ms = epoch_ms(SystemTime::now());
    Inventory {
        configured: !roots.is_empty(),
        roots_readable,
        installs,
        unreadable,
        scope: format!("this-device:{}", std::env::consts::OS),
        checked_at_ms,
        catalog_sync: catalog_sync(data_dir, org_root, checked_at_ms),
    }
}

#[derive(Default, Debug, PartialEq, Eq)]
struct Frontmatter {
    name: Option<String>,
    version: Option<String>,
    catalog_id: Option<String>,
}

/// The few SKILL.md frontmatter keys the proof needs: `name`, `version` (top
/// level or under `metadata:`) and `prompt-hub-id`. Anything else is ignored;
/// a file without a closed frontmatter block has none.
fn frontmatter(text: &str) -> Frontmatter {
    let mut result = Frontmatter::default();
    let mut lines = text.lines();
    if lines.next().map(str::trim_end) != Some("---") {
        return result;
    }
    let mut block = Vec::new();
    let mut closed = false;
    for line in lines {
        if line.trim_end() == "---" {
            closed = true;
            break;
        }
        block.push(line);
    }
    if !closed {
        return result;
    }
    let mut in_metadata = false;
    for line in block {
        let indented = line.starts_with(' ') || line.starts_with('\t');
        if !indented {
            in_metadata = line.trim_end() == "metadata:";
        }
        if indented && !in_metadata {
            continue;
        }
        let Some((key, value)) = line.trim().split_once(':') else {
            continue;
        };
        let value = unquote(value.trim());
        match (indented, key.trim()) {
            (false, "name") => result.name = Some(value),
            (_, "version") if result.version.is_none() || !indented => result.version = Some(value),
            (_, "prompt-hub-id") => {
                result.catalog_id = Some(value.replace('-', "").to_ascii_lowercase())
            }
            _ => {}
        }
    }
    result
}

fn unquote(value: &str) -> String {
    let stripped = value
        .strip_prefix('"')
        .and_then(|v| v.strip_suffix('"'))
        .or_else(|| value.strip_prefix('\'').and_then(|v| v.strip_suffix('\'')))
        .unwrap_or(value);
    stripped.trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    fn tempdir(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!(
            "prompt-hub-skill-proof-{tag}-{}-{}",
            std::process::id(),
            epoch_ms(SystemTime::now())
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn reads_name_version_and_catalog_id_from_frontmatter() {
        assert_eq!(
            frontmatter("---\nname: review\nversion: \"V1\"\nprompt-hub-id: 0123-4567\n---\n# x"),
            Frontmatter {
                name: Some("review".into()),
                version: Some("V1".into()),
                catalog_id: Some("01234567".into()),
            }
        );
        assert_eq!(
            frontmatter("---\nname: r\nmetadata:\n  version: '2'\nother:\n  version: 9\n---\n")
                .version,
            Some("2".into())
        );
        assert_eq!(frontmatter("name: r\nversion: 1\n"), Frontmatter::default());
        assert_eq!(frontmatter("---\nname: r\n"), Frontmatter::default());
    }

    #[test]
    fn missing_config_means_no_roots_and_bad_config_is_an_error() {
        let dir = tempdir("config");
        assert_eq!(configured_roots(&dir).unwrap(), Vec::<PathBuf>::new());
        for bad in [
            "{\"roots\":[\"relative/skills\"]}",
            "{\"roots\":[\"/\"]}",
            "{\"roots\":[\"/a/../b\"]}",
            "{\"roots\":[],\"extra\":1}",
            "not json",
        ] {
            fs::write(dir.join(ROOTS_FILE), bad).unwrap();
            assert!(configured_roots(&dir).is_err(), "accepted {bad}");
        }
        fs::write(dir.join(ROOTS_FILE), "{\"roots\":[\"/opt/skills\"]}").unwrap();
        assert_eq!(
            configured_roots(&dir).unwrap(),
            vec![PathBuf::from("/opt/skills")]
        );
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn scans_one_level_and_reports_names_without_paths() {
        let base = tempdir("scan");
        let root = base.join("skills");
        write(
            &root.join("review/SKILL.md"),
            "---\nname: review\nversion: V1\n---\n",
        );
        write(&root.join("plain/SKILL.md"), "# no frontmatter\n");
        write(&root.join("deep/nested/SKILL.md"), "---\nname: deep\n---\n");
        write(&root.join("notes.txt"), "not a skill");
        write(&root.join(".hidden/SKILL.md"), "---\nname: hidden\n---\n");
        let inventory = scan(std::slice::from_ref(&root), &base, &base.join("org"));
        assert!(inventory.configured);
        assert!(inventory.roots_readable);
        assert_eq!(
            inventory.installs,
            vec![
                Install {
                    name: "plain".into(),
                    version: None,
                    catalog_id: None
                },
                Install {
                    name: "review".into(),
                    version: Some("V1".into()),
                    catalog_id: None
                },
            ]
        );
        assert!(inventory.unreadable.is_empty());
        assert_eq!(inventory.catalog_sync, None);
        let json = serde_json::to_string(&inventory).unwrap();
        assert!(
            !json.contains(base.to_str().unwrap()),
            "path leaked: {json}"
        );
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_long_chinese_skill_is_read_wherever_the_cut_falls() {
        let base = tempdir("long");
        let root = base.join("skills");
        // Three byte offsets, so the cut lands on every position of a character.
        for pad in 0..3 {
            let text = format!(
                "---\nname: s{pad}\nversion: V1\n---\n{}{}",
                "a".repeat(pad),
                "汉".repeat(30_000)
            );
            write(&root.join(format!("s{pad}/SKILL.md")), &text);
        }
        fs::create_dir_all(root.join("broken")).unwrap();
        fs::write(root.join("broken/SKILL.md"), b"---\nname: \xff\n---\n").unwrap();
        let inventory = scan(std::slice::from_ref(&root), &base, &base);
        let names: Vec<_> = inventory.installs.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(names, ["s0", "s1", "s2"]);
        assert_eq!(inventory.unreadable, ["broken"]);
        fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn a_missing_root_proves_nothing() {
        let base = tempdir("missing");
        let inventory = scan(&[base.join("absent")], &base, &base);
        assert!(inventory.configured);
        assert!(!inventory.roots_readable);
        let none = scan(&[], &base, &base);
        assert!(!none.configured);
        fs::remove_dir_all(base).unwrap();
    }

    const REV: &str = "0123456789abcdef0123456789abcdef01234567";
    const GEN_A: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const GEN_B: &str = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

    fn receipt(generation: &str, synced_at_ms: u64) -> String {
        format!(
            "{{\"schemaVersion\":1,\"revision\":\"{REV}\",\"generation\":\"{generation}\",\"syncedAtMs\":{synced_at_ms}}}"
        )
    }

    #[test]
    fn catalog_sync_needs_a_receipt_for_the_generation_on_disk() {
        let base = tempdir("sync");
        let org = base.join("org");
        // A successful fetch alone (FETCH_HEAD) proves nothing.
        write(&org.join(".git/FETCH_HEAD"), "abc\n");
        write(
            &org.join("catalog/skills.json"),
            &format!("{{\"schemaVersion\":1,\"library\":\"skills\",\"generation\":\"{GEN_A}\",\"rows\":[]}}"),
        );
        assert_eq!(catalog_sync(&base, &org, 2_000), None);
        write(&base.join(RECEIPT_FILE), &receipt(GEN_A, 1_000));
        assert_eq!(
            catalog_sync(&base, &org, 2_000),
            Some(CatalogSync {
                revision: REV.into(),
                synced_at_ms: 1_000
            })
        );
        // From the future, for another generation, or malformed: no proof.
        assert_eq!(catalog_sync(&base, &org, 999), None);
        write(&base.join(RECEIPT_FILE), &receipt(GEN_B, 1_000));
        assert_eq!(catalog_sync(&base, &org, 2_000), None);
        write(&base.join(RECEIPT_FILE), "{\"schemaVersion\":1}");
        assert_eq!(catalog_sync(&base, &org, 2_000), None);
        // A legacy catalog has no generation to bind the receipt to.
        write(&base.join(RECEIPT_FILE), &receipt(GEN_A, 1_000));
        write(&org.join("catalog/skills.json"), "[]");
        assert_eq!(catalog_sync(&base, &org, 2_000), None);
        fs::remove_dir_all(base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_fifo_is_never_opened() {
        let base = tempdir("fifo");
        let root = base.join("skills");
        fs::create_dir_all(root.join("pipe")).unwrap();
        let status = std::process::Command::new("mkfifo")
            .arg(root.join("pipe/SKILL.md"))
            .status();
        if status.is_ok_and(|s| s.success()) {
            // Opening a FIFO for reading would block this scan forever.
            let inventory = scan(std::slice::from_ref(&root), &base, &base);
            assert_eq!(inventory.unreadable, ["pipe"]);
            std::process::Command::new("mkfifo")
                .arg(base.join(RECEIPT_FILE))
                .status()
                .unwrap();
            assert_eq!(catalog_sync(&base, &base, 1), None);
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_root_that_is_a_link_or_home_is_refused() {
        use std::os::unix::fs::symlink;
        let base = tempdir("rootlink");
        let real = base.join("real");
        write(&real.join("x/SKILL.md"), "---\nname: x\n---\n");
        symlink(&real, base.join("link")).unwrap();
        let linked = scan(&[base.join("link")], &base, &base);
        assert!(!linked.roots_readable);
        assert!(linked.installs.is_empty());
        let disk = scan(&[PathBuf::from("/")], &base, &base);
        assert!(!disk.roots_readable);
        assert!(disk.installs.is_empty());
        if let Some(home) = std::env::var_os("HOME") {
            let home = scan(&[PathBuf::from(home)], &base, &base);
            assert!(!home.roots_readable);
            assert!(home.installs.is_empty());
        }
        fs::remove_dir_all(base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_followed_only_inside_the_root() {
        use std::os::unix::fs::symlink;
        let base = tempdir("links");
        let root = base.join("skills");
        write(
            &root.join("real/SKILL.md"),
            "---\nname: real\nversion: V1\n---\n",
        );
        write(&base.join("outside/SKILL.md"), "---\nname: escape\n---\n");
        write(&base.join("secret.md"), "---\nname: secret\n---\n");
        write(&root.join("leaky/README"), "");
        symlink(root.join("real"), root.join("alias")).unwrap();
        symlink(base.join("outside"), root.join("escape")).unwrap();
        symlink(base.join("secret.md"), root.join("leaky/SKILL.md")).unwrap();
        let inventory = scan(std::slice::from_ref(&root), &base, &base);
        let names: Vec<_> = inventory.installs.iter().map(|i| i.name.as_str()).collect();
        assert_eq!(names, ["real", "real"]);
        assert_eq!(inventory.unreadable, ["escape", "leaky"]);
        fs::remove_dir_all(base).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_entry_is_reported_not_skipped() {
        use std::os::unix::fs::PermissionsExt;
        let base = tempdir("perm");
        let root = base.join("skills");
        write(&root.join("locked/SKILL.md"), "---\nname: locked\n---\n");
        let file = root.join("locked/SKILL.md");
        fs::set_permissions(&file, fs::Permissions::from_mode(0o000)).unwrap();
        // Root (e.g. CI containers) can read anything; the check is moot there.
        if File::open(&file).is_err() {
            let inventory = scan(std::slice::from_ref(&root), &base, &base);
            assert_eq!(inventory.unreadable, ["locked"]);
            assert!(inventory.installs.is_empty());
        }
        fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
        fs::remove_dir_all(base).unwrap();
    }
}

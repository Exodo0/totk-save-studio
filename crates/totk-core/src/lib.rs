//! File discovery, bounded TOTK parsing, and transactional writes. No UI dependencies.
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

pub mod settings;

const MIN_PROGRESS: usize = 2_307_552;
const MAX_PROGRESS: usize = 4_194_304;
const MAX_CAPTION: usize = 1_048_576;
const MAGIC: u32 = 0x01020304;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0}")]
    Invalid(String),
    #[error("The save changed outside the app. Reload before saving.")]
    Conflict,
    #[error("File error: {0}")]
    Io(#[from] std::io::Error),
    #[error("Invalid backup metadata: {0}")]
    Json(#[from] serde_json::Error),
}
pub type Result<T> = std::result::Result<T, Error>;

fn invalid(message: &str) -> Error {
    Error::Invalid(message.into())
}
pub fn fingerprint(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

fn u32_at(bytes: &[u8], offset: usize) -> Result<u32> {
    let end = offset
        .checked_add(4)
        .ok_or_else(|| invalid("Pointer out of range."))?;
    let data = bytes
        .get(offset..end)
        .ok_or_else(|| invalid("Truncated file or out-of-range pointer."))?;
    Ok(u32::from_le_bytes(data.try_into().unwrap()))
}

fn read_bounded(path: &Path, maximum: usize) -> Result<Vec<u8>> {
    let mut file = File::open(path)?;
    if file.metadata()?.len() > maximum as u64 {
        return Err(invalid("The file exceeds the supported size."));
    }
    let mut data = Vec::new();
    Read::by_ref(&mut file)
        .take(maximum as u64 + 1)
        .read_to_end(&mut data)?;
    if data.len() > maximum {
        return Err(invalid("The file exceeds the supported size."));
    }
    Ok(data)
}

fn table(bytes: &[u8], end: usize) -> Result<HashMap<u32, u32>> {
    if u32_at(bytes, 0)? != MAGIC || end < 40 || end > bytes.len() || !(end - 40).is_multiple_of(8)
    {
        return Err(invalid("Invalid header or hash table."));
    }
    let mut values = HashMap::new();
    for offset in (40..end).step_by(8) {
        values.insert(u32_at(bytes, offset)?, u32_at(bytes, offset + 4)?);
    }
    Ok(values)
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct ProgressInfo {
    pub version: String,
    pub rupees: Option<u32>,
    pub hearts: Option<f32>,
    pub playtime_seconds: Option<u32>,
    pub position: Option<[f32; 3]>,
}

pub fn parse_progress(bytes: &[u8]) -> Result<ProgressInfo> {
    if !(MIN_PROGRESS..MAX_PROGRESS).contains(&bytes.len()) {
        return Err(invalid(
            "The file size does not match a supported progress.sav.",
        ));
    }
    let end = u32_at(bytes, 8)? as usize;
    let values = table(bytes, end)?;
    for hash in [0xa77921d7, 0xfbe01da1, 0xc884818d, 0xe573f564] {
        if !values.contains_key(&hash) {
            return Err(invalid("Required TOTK variables are missing."));
        }
    }
    let version = match (bytes.len(), u32_at(bytes, 4)?, end) {
        (2_307_552, 0x0046c3c8, 0x3c050) => "1.0",
        (2_307_656, 0x0047e0f4, 0x3c088) => "1.1.x / 1.2.x",
        (2_307_856, 0x0049e946, 0x3c138) => "1.4.x",
        _ => "Mod / formato personalizado",
    }
    .to_string();
    let pointer = values[&0xc884818d] as usize;
    let x = f32::from_bits(u32_at(bytes, pointer)?);
    let vertical = f32::from_bits(u32_at(bytes, pointer + 4)?);
    let depth = f32::from_bits(u32_at(bytes, pointer + 8)?);
    let position = [x, -depth, vertical - 105.0];
    Ok(ProgressInfo {
        version,
        rupees: values.get(&0xa77921d7).copied(),
        hearts: values.get(&0xfbe01da1).map(|v| *v as f32 / 4.0),
        playtime_seconds: values.get(&0xe573f564).copied(),
        position: position.iter().all(|v| v.is_finite()).then_some(position),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
pub struct SaveDate {
    pub year: u32,
    pub month: u32,
    pub day: u32,
    pub hour: u32,
    pub minute: u32,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CaptionInfo {
    pub date: Option<SaveDate>,
    pub autosave: Option<bool>,
    pub thumbnail: Option<String>,
}

pub fn parse_caption(bytes: &[u8]) -> Result<CaptionInfo> {
    if bytes.len() > MAX_CAPTION {
        return Err(invalid("caption.sav demasiado grande."));
    }
    let end = u32_at(bytes, 8)? as usize;
    let values = table(bytes, end)?;
    let get = |hash| values.get(&hash).copied();
    let date = match (
        get(0x9811a3f7),
        get(0xdfd840d3),
        get(0xbd46f485),
        get(0x23f3d75e),
        get(0x27853bf7),
    ) {
        (Some(year), Some(month), Some(day), Some(hour), Some(minute))
            if (2000..=2200).contains(&year)
                && (1..=12).contains(&month)
                && (1..=31).contains(&day)
                && hour < 24
                && minute < 60 =>
        {
            Some(SaveDate {
                year,
                month,
                day,
                hour,
                minute,
            })
        }
        _ => None,
    };
    let thumbnail = if let Some(pointer) = get(0x63696a32) {
        let pointer = pointer as usize;
        let length = u32_at(bytes, pointer)? as usize;
        let start = pointer
            .checked_add(4)
            .ok_or_else(|| invalid("Invalid JPEG pointer."))?;
        let end = start
            .checked_add(length)
            .ok_or_else(|| invalid("Invalid JPEG size."))?;
        let jpeg = bytes
            .get(start..end)
            .ok_or_else(|| invalid("The thumbnail is truncated."))?;
        if !jpeg.starts_with(&[0xff, 0xd8, 0xff]) || !jpeg.ends_with(&[0xff, 0xd9]) {
            return Err(invalid("The thumbnail is not a valid JPEG."));
        }
        Some(format!("data:image/jpeg;base64,{}", STANDARD.encode(jpeg)))
    } else {
        None
    };
    Ok(CaptionInfo {
        date,
        autosave: get(0x25f03caa).map(|v| v & 0xff == 1),
        thumbnail,
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Slot {
    pub id: String,
    pub profile: String,
    pub name: String,
    pub path: PathBuf,
    pub modified_ms: u64,
    pub info: Option<ProgressInfo>,
    pub caption: CaptionInfo,
    pub warnings: Vec<String>,
    pub error: Option<String>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct ScanResult {
    pub root: PathBuf,
    pub slots: Vec<Slot>,
    pub warnings: Vec<String>,
}

fn path_key(path: &Path) -> String {
    fingerprint(path.to_string_lossy().as_bytes())
}
fn milliseconds(time: SystemTime) -> u64 {
    time.duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
fn read_slot(path: PathBuf) -> Slot {
    let progress = path.join("progress.sav");
    let parsed = read_bounded(&progress, MAX_PROGRESS).and_then(|b| parse_progress(&b));
    let (info, error) = match parsed {
        Ok(v) => (Some(v), None),
        Err(e) => (None, Some(e.to_string())),
    };
    let mut warnings = Vec::new();
    let caption = match read_bounded(&path.join("caption.sav"), MAX_CAPTION)
        .and_then(|b| parse_caption(&b))
    {
        Ok(v) => v,
        Err(e) => {
            warnings.push(format!("Thumbnail unavailable: {e}"));
            CaptionInfo::default()
        }
    };
    Slot {
        id: path_key(&path),
        profile: path
            .parent()
            .and_then(Path::file_name)
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        modified_ms: fs::metadata(&progress)
            .and_then(|v| v.modified())
            .map(milliseconds)
            .unwrap_or_default(),
        path,
        info,
        caption,
        warnings,
        error,
    }
}

fn discover(path: &Path, depth: usize, slots: &mut Vec<Slot>, warnings: &mut Vec<String>) {
    if path.join("progress.sav").is_file() {
        if fs::symlink_metadata(path.join("progress.sav"))
            .map(|m| m.file_type().is_symlink())
            .unwrap_or(true)
        {
            warnings.push(format!("Skipped symbolic link {}", path.display()));
        } else {
            slots.push(read_slot(path.to_path_buf()));
        }
        return;
    }
    if depth >= 8 {
        warnings.push(format!("Search depth limit reached at {}", path.display()));
        return;
    }
    let entries = match fs::read_dir(path) {
        Ok(v) => v,
        Err(e) => {
            warnings.push(format!("{}: {e}", path.display()));
            return;
        }
    };
    for entry in entries {
        let entry = match entry {
            Ok(v) => v,
            Err(e) => {
                warnings.push(e.to_string());
                continue;
            }
        };
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if name.starts_with('.')
            || [
                "save-backup",
                "save-tx",
                "backups",
                "album",
                "picturebook",
                "cache",
                "storage",
                "temp",
            ]
            .contains(&name.as_str())
        {
            continue;
        }
        if entry.file_type().map(|v| v.is_dir()).unwrap_or(false) {
            discover(&entry.path(), depth + 1, slots, warnings);
        }
    }
}

pub fn scan(root: &Path) -> Result<ScanResult> {
    let mut root = fs::canonicalize(root)?;
    if !root.is_dir() {
        return Err(invalid("Select a save folder."));
    }
    if root.join("save").is_dir() {
        root = fs::canonicalize(root.join("save"))?;
    }
    let mut result = ScanResult {
        root: root.clone(),
        slots: Vec::new(),
        warnings: Vec::new(),
    };
    discover(&root, 0, &mut result.slots, &mut result.warnings);
    result.slots.sort_by(|a, b| {
        a.profile
            .cmp(&b.profile)
            .then_with(|| b.caption.date.cmp(&a.caption.date))
            .then_with(|| a.caption.autosave.cmp(&b.caption.autosave))
            .then_with(|| b.modified_ms.cmp(&a.modified_ms))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(result)
}

/// Reject symlink substitution between scanning, opening and saving.
pub fn read_progress(slot: &Path) -> Result<Vec<u8>> {
    let canonical = fs::canonicalize(slot)?;
    if dunce::simplified(&canonical) != dunce::simplified(slot)
        || fs::symlink_metadata(slot.join("progress.sav"))?
            .file_type()
            .is_symlink()
    {
        return Err(invalid(
            "The save path changed or is a symbolic link. Scan again.",
        ));
    }
    let bytes = read_bounded(&slot.join("progress.sav"), MAX_PROGRESS)?;
    parse_progress(&bytes)?;
    Ok(bytes)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Backup {
    pub id: String,
    pub created_ms: u64,
    pub fingerprint: String,
    pub size: usize,
    pub source: PathBuf,
}
#[derive(Debug, Serialize, Deserialize)]
pub struct SaveReceipt {
    pub fingerprint: String,
    pub backup: Option<Backup>,
    pub unchanged: bool,
}

fn backup_root(data: &Path, slot: &Path) -> PathBuf {
    data.join(path_key(slot))
}
pub fn list_backups(data: &Path, slot: &Path) -> Result<Vec<Backup>> {
    let root = backup_root(data, slot);
    if !root.exists() {
        return Ok(Vec::new());
    }
    let mut backups = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        if !entry.file_type()?.is_dir() {
            continue;
        }
        if let Ok(bytes) = read_bounded(&entry.path().join("manifest.json"), 16_384) {
            if let Ok(backup) = serde_json::from_slice::<Backup>(&bytes) {
                if backup.source == slot && entry.file_name().to_string_lossy() == backup.id {
                    backups.push(backup);
                }
            }
        }
    }
    backups.sort_by(|a, b| {
        b.created_ms
            .cmp(&a.created_ms)
            .then_with(|| b.id.cmp(&a.id))
    });
    Ok(backups)
}

fn create_backup(data: &Path, slot: &Path, bytes: &[u8]) -> Result<Backup> {
    let root = backup_root(data, slot);
    fs::create_dir_all(&root)?;
    let temp = tempfile::Builder::new()
        .prefix(".pending-")
        .tempdir_in(&root)?;
    let now = SystemTime::now();
    let id = format!(
        "{}-{}",
        milliseconds(now),
        now.duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    let backup = Backup {
        id: id.clone(),
        created_ms: milliseconds(now),
        fingerprint: fingerprint(bytes),
        size: bytes.len(),
        source: slot.to_path_buf(),
    };
    for (name, contents) in [
        ("progress.sav", bytes.to_vec()),
        ("manifest.json", serde_json::to_vec_pretty(&backup)?),
    ] {
        let mut file = File::create(temp.path().join(name))?;
        file.write_all(&contents)?;
        file.sync_all()?;
    }
    fs::rename(temp.path(), root.join(id))?;
    if let Ok(dir) = File::open(&root) {
        let _ = dir.sync_all();
    }
    Ok(backup)
}

pub fn save(data: &Path, slot: &Path, expected: &str, bytes: &[u8]) -> Result<SaveReceipt> {
    let original = read_progress(slot)?;
    if fingerprint(&original) != expected {
        return Err(Error::Conflict);
    }
    parse_progress(bytes)?;
    if bytes.len() != original.len() || bytes[..12] != original[..12] {
        return Err(invalid("The edit changed the save size or header."));
    }
    if bytes == original {
        return Ok(SaveReceipt {
            fingerprint: expected.into(),
            backup: None,
            unchanged: true,
        });
    }
    let target = slot.join("progress.sav");
    let mut temporary = tempfile::Builder::new()
        .prefix(".totk-")
        .tempfile_in(slot)?;
    temporary
        .as_file()
        .set_permissions(fs::metadata(&target)?.permissions())?;
    temporary.write_all(bytes)?;
    temporary.as_file().sync_all()?;
    if fingerprint(&read_progress(slot)?) != expected {
        return Err(Error::Conflict);
    }
    let backup = create_backup(data, slot, &original)?;
    if fingerprint(&read_progress(slot)?) != expected {
        return Err(Error::Conflict);
    }
    temporary.persist(&target).map_err(|e| Error::Io(e.error))?;
    if let Ok(dir) = File::open(slot) {
        let _ = dir.sync_all();
    }
    Ok(SaveReceipt {
        fingerprint: fingerprint(bytes),
        backup: Some(backup),
        unchanged: false,
    })
}

pub fn restore(data: &Path, slot: &Path, id: &str, expected: &str) -> Result<SaveReceipt> {
    let backup = list_backups(data, slot)?
        .into_iter()
        .find(|b| b.id == id)
        .ok_or_else(|| invalid("Backup not found."))?;
    let bytes = read_bounded(
        &backup_root(data, slot)
            .join(&backup.id)
            .join("progress.sav"),
        MAX_PROGRESS,
    )?;
    if bytes.len() != backup.size || fingerprint(&bytes) != backup.fingerprint {
        return Err(invalid("The backup is damaged."));
    }
    save(data, slot, expected, &bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    // Windows CI may expose the temporary directory through a short path.
    pub(super) fn canonical_tempdir() -> tempfile::TempDir {
        let root = fs::canonicalize(std::env::temp_dir()).unwrap();
        tempfile::tempdir_in(root).unwrap()
    }
    const FIXTURE: &[u8] = include_bytes!("../../../tests/fixtures/upstream-progress.sav");
    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let temp = canonical_tempdir();
        let slot = temp.path().join("save/profile/slot_01");
        fs::create_dir_all(&slot).unwrap();
        fs::write(slot.join("progress.sav"), FIXTURE).unwrap();
        let data = temp.path().join("app-data");
        (temp, slot, data)
    }
    fn edited() -> Vec<u8> {
        let mut bytes = FIXTURE.to_vec();
        let offset = (40..u32_at(&bytes, 8).unwrap() as usize)
            .step_by(8)
            .find(|i| u32_at(&bytes, *i).unwrap() == 0xa77921d7)
            .unwrap()
            + 4;
        bytes[offset..offset + 4].copy_from_slice(&9999_u32.to_le_bytes());
        bytes
    }
    #[test]
    fn parses_upstream_and_rejects_truncation() {
        assert!(parse_progress(FIXTURE).unwrap().rupees.is_some());
        assert!(parse_progress(&FIXTURE[..100]).is_err());
        let mut corrupt = FIXTURE.to_vec();
        corrupt[8..12].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_progress(&corrupt).is_err());
    }
    #[test]
    fn bad_pointer_is_rejected() {
        let mut bytes = FIXTURE.to_vec();
        let offset = (40..u32_at(&bytes, 8).unwrap() as usize)
            .step_by(8)
            .find(|i| u32_at(&bytes, *i).unwrap() == 0xc884818d)
            .unwrap()
            + 4;
        bytes[offset..offset + 4].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_progress(&bytes).is_err());
    }
    #[test]
    fn extracts_caption_by_hash_and_rejects_bad_image_bounds() {
        let jpeg = include_bytes!("../../../public/vendor/editor/thumb.jpg");
        let mut bytes = vec![0u8; 452 + jpeg.len()];
        bytes[..4].copy_from_slice(&MAGIC.to_le_bytes());
        bytes[8..12].copy_from_slice(&448u32.to_le_bytes());
        let fields = [
            (0x9811a3f7u32, 2026u32),
            (0xdfd840d3, 11),
            (0xbd46f485, 30),
            (0x23f3d75e, 22),
            (0x27853bf7, 24),
            (0x25f03caa, 0),
            (0x63696a32, 448),
        ];
        for (i, (hash, value)) in fields.iter().enumerate() {
            let p = 40 + i * 8;
            bytes[p..p + 4].copy_from_slice(&hash.to_le_bytes());
            bytes[p + 4..p + 8].copy_from_slice(&value.to_le_bytes());
        }
        bytes[448..452].copy_from_slice(&(jpeg.len() as u32).to_le_bytes());
        bytes[452..].copy_from_slice(jpeg);
        let result = parse_caption(&bytes).unwrap();
        assert_eq!(result.autosave, Some(false));
        assert_eq!(result.date.unwrap().year, 2026);
        assert!(result
            .thumbnail
            .unwrap()
            .starts_with("data:image/jpeg;base64,"));
        bytes[448..452].copy_from_slice(&u32::MAX.to_le_bytes());
        assert!(parse_caption(&bytes).is_err());
        assert!(parse_caption(&[]).is_err());
    }
    #[test]
    fn finds_active_save_and_tolerates_missing_caption() {
        let (temp, slot, _) = setup();
        let ignored = temp.path().join("save-backup/profile/slot_00");
        fs::create_dir_all(&ignored).unwrap();
        fs::write(ignored.join("progress.sav"), FIXTURE).unwrap();
        let result = scan(temp.path()).unwrap();
        assert_eq!(result.slots.len(), 1);
        assert_eq!(
            fs::canonicalize(&result.slots[0].path).unwrap(),
            fs::canonicalize(&slot).unwrap()
        );
        assert_eq!(result.slots[0].warnings.len(), 1);
        assert_eq!(scan(&slot).unwrap().slots.len(), 1);
    }
    #[test]
    fn no_op_does_not_create_backups_or_write() {
        let (_temp, slot, data) = setup();
        let before = fs::metadata(slot.join("progress.sav"))
            .unwrap()
            .modified()
            .unwrap();
        assert!(
            save(&data, &slot, &fingerprint(FIXTURE), FIXTURE)
                .unwrap()
                .unchanged
        );
        assert!(!data.exists());
        assert_eq!(
            before,
            fs::metadata(slot.join("progress.sav"))
                .unwrap()
                .modified()
                .unwrap()
        );
    }
    #[test]
    fn save_and_restore_preserve_bytes_and_other_files() {
        let (_temp, slot, data) = setup();
        fs::write(slot.join("caption.sav"), b"untouched").unwrap();
        let changed = edited();
        let receipt = save(&data, &slot, &fingerprint(FIXTURE), &changed).unwrap();
        assert_eq!(read_progress(&slot).unwrap(), changed);
        assert_eq!(fs::read(slot.join("caption.sav")).unwrap(), b"untouched");
        let backups = list_backups(&data, &slot).unwrap();
        assert_eq!(backups.len(), 1);
        restore(&data, &slot, &backups[0].id, &receipt.fingerprint).unwrap();
        assert_eq!(read_progress(&slot).unwrap(), FIXTURE);
        assert_eq!(list_backups(&data, &slot).unwrap().len(), 2);
    }
    #[test]
    fn external_change_blocks_save_and_restore() {
        let (_temp, slot, data) = setup();
        fs::write(slot.join("progress.sav"), edited()).unwrap();
        assert!(matches!(
            save(&data, &slot, &fingerprint(FIXTURE), FIXTURE),
            Err(Error::Conflict)
        ));
        assert!(!data.exists());
    }
    #[test]
    fn invalid_candidate_never_replaces_original() {
        let (_temp, slot, data) = setup();
        assert!(save(&data, &slot, &fingerprint(FIXTURE), &FIXTURE[..100]).is_err());
        assert_eq!(read_progress(&slot).unwrap(), FIXTURE);
        assert!(!data.exists());
    }
    #[test]
    fn failed_backup_leaves_original_intact() {
        let (_temp, slot, data) = setup();
        fs::write(&data, b"not a directory").unwrap();
        assert!(save(&data, &slot, &fingerprint(FIXTURE), &edited()).is_err());
        assert_eq!(read_progress(&slot).unwrap(), FIXTURE);
        assert_eq!(fs::read_dir(slot).unwrap().count(), 1);
    }
    #[test]
    fn tampered_backup_cannot_be_restored() {
        let (_temp, slot, data) = setup();
        let changed = edited();
        let receipt = save(&data, &slot, &fingerprint(FIXTURE), &changed).unwrap();
        let backup = receipt.backup.unwrap();
        fs::write(
            backup_root(&data, &slot)
                .join(&backup.id)
                .join("progress.sav"),
            &FIXTURE[..20],
        )
        .unwrap();
        assert!(restore(&data, &slot, &backup.id, &receipt.fingerprint).is_err());
        assert_eq!(read_progress(&slot).unwrap(), changed);
        assert!(restore(&data, &slot, "../../elsewhere", &receipt.fingerprint).is_err());
    }
    #[cfg(unix)]
    #[test]
    fn symlinks_are_not_followed() {
        let (temp, slot, _) = setup();
        let link = temp.path().join("link");
        std::os::unix::fs::symlink(&slot, &link).unwrap();
        assert!(read_progress(&link).is_err());
    }
}

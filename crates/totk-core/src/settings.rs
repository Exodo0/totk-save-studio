//! Versioned preferences and verified, non-destructive backup relocation.
use super::{fingerprint, invalid, read_bounded, Backup, Result, MAX_PROGRESS};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::Write,
    path::{Path, PathBuf},
};

pub const LANGUAGES: &[&str] = &[
    "en", "fr", "fr_alt", "de", "it", "es", "es_alt", "nl", "ru", "ja", "ko", "zh", "zh_alt",
];
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub version: u32,
    pub last_root: Option<String>,
    pub language: Option<String>,
    pub backup_root: Option<String>,
    pub setup_complete: bool,
}
impl Default for Settings {
    fn default() -> Self {
        Self {
            version: 2,
            last_root: None,
            language: None,
            backup_root: None,
            setup_complete: false,
        }
    }
}
impl Settings {
    pub fn load(data: &Path) -> Result<Self> {
        match fs::read(data.join("settings.json")) {
            Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.into()),
        }
    }
    pub fn backups(&self, data: &Path) -> PathBuf {
        self.backup_root
            .as_ref()
            .map(PathBuf::from)
            .unwrap_or_else(|| data.join("backups"))
    }
}

/// Resolve a future directory without creating it (also resolves symlink ancestors).
fn resolved(path: &Path) -> Result<PathBuf> {
    if !path.is_absolute() {
        return Err(invalid("absolute_path_required"));
    }
    if path
        .components()
        .any(|c| matches!(c, std::path::Component::ParentDir))
    {
        return Err(invalid("absolute_path_required"));
    }
    if path.exists() {
        return Ok(fs::canonicalize(path)?);
    }
    let parent = path
        .parent()
        .ok_or_else(|| invalid("absolute_path_required"))?;
    Ok(resolved(parent)?.join(
        path.file_name()
            .ok_or_else(|| invalid("absolute_path_required"))?,
    ))
}
fn overlaps(a: &Path, b: &Path) -> bool {
    a.starts_with(b) || b.starts_with(a)
}

/// Refuse to treat the backup repository as active saves, or put backups among saves.
pub fn validate_roots(saves: Option<&Path>, backups: &Path) -> Result<()> {
    let backups = resolved(backups)?;
    if let Some(saves) = saves {
        if overlaps(&resolved(saves)?, &backups) {
            return Err(invalid("backup_save_overlap"));
        }
    }
    Ok(())
}

fn verified_record(path: &Path, group: &str, id: &str) -> Result<(Backup, Vec<u8>, Vec<u8>)> {
    for name in ["manifest.json", "progress.sav"] {
        if fs::symlink_metadata(path.join(name))?
            .file_type()
            .is_symlink()
        {
            return Err(invalid("backup_invalid"));
        }
    }
    let manifest = read_bounded(&path.join("manifest.json"), 16_384)?;
    let backup: Backup = serde_json::from_slice(&manifest)?;
    let bytes = read_bounded(&path.join("progress.sav"), MAX_PROGRESS)?;
    if backup.id != id
        || super::path_key(&backup.source) != group
        || bytes.len() != backup.size
        || fingerprint(&bytes) != backup.fingerprint
    {
        return Err(invalid("backup_invalid"));
    }
    Ok((backup, bytes, manifest))
}

/// Copies only validated records; original bytes are never removed. Repeating is safe.
pub fn relocate_backups(source: &Path, destination: &Path) -> Result<usize> {
    let source = resolved(source)?;
    let destination = resolved(destination)?;
    if source == destination {
        return Ok(0);
    }
    if overlaps(&source, &destination) {
        return Err(invalid("backup_overlap"));
    }
    fs::create_dir_all(&destination)?;
    let _probe = tempfile::NamedTempFile::new_in(&destination)?;
    if !source.exists() {
        return Ok(0);
    }
    let mut copied = 0;
    for group in fs::read_dir(&source)? {
        let group = group?;
        if !group.file_type()?.is_dir() {
            continue;
        }
        let key = group.file_name().to_string_lossy().into_owned();
        if key.len() != 64 || !key.bytes().all(|c| c.is_ascii_hexdigit()) {
            continue;
        }
        for entry in fs::read_dir(group.path())? {
            let entry = entry?;
            if !entry.file_type()?.is_dir() {
                continue;
            }
            let id = entry.file_name().to_string_lossy().into_owned();
            if id.starts_with('.') {
                continue;
            }
            let (backup, bytes, manifest) = verified_record(&entry.path(), &key, &id)?;
            let target_group = destination.join(&key);
            if target_group.exists()
                && fs::symlink_metadata(&target_group)?
                    .file_type()
                    .is_symlink()
            {
                return Err(invalid("backup_invalid"));
            }
            fs::create_dir_all(&target_group)?;
            let target = target_group.join(&id);
            if target.exists() {
                if fs::symlink_metadata(&target)?.file_type().is_symlink() {
                    return Err(invalid("backup_conflict"));
                }
                let (other, other_bytes, _) = verified_record(&target, &key, &id)?;
                if backup.source != other.source
                    || backup.created_ms != other.created_ms
                    || bytes != other_bytes
                {
                    return Err(invalid("backup_conflict"));
                }
                continue;
            }
            let pending = tempfile::Builder::new()
                .prefix(".migration-")
                .tempdir_in(&target_group)?;
            for (name, content) in [("progress.sav", bytes), ("manifest.json", manifest)] {
                let mut file = File::create(pending.path().join(name))?;
                file.write_all(&content)?;
                file.sync_all()?;
            }
            verified_record(pending.path(), &key, &id)?;
            fs::rename(pending.path(), &target)?;
            sync_directory(&target_group)?;
            copied += 1;
        }
    }
    Ok(copied)
}

// Windows does not support opening directories with File::open for fsync.
fn sync_directory(path: &Path) -> Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

fn persist_settings(data: &Path, settings: &Settings) -> Result<()> {
    fs::create_dir_all(data)?;
    let mut pending = tempfile::NamedTempFile::new_in(data)?;
    pending.write_all(&serde_json::to_vec_pretty(settings)?)?;
    pending.as_file().sync_all()?;
    pending
        .persist(data.join("settings.json"))
        .map_err(|e| super::Error::Io(e.error))?;
    sync_directory(data)
}

/// Copy legacy settings and verified default backups without deleting the originals.
/// Explicit custom backup locations remain unchanged.
pub fn migrate_legacy(data: &Path, legacy: &Path) -> Result<()> {
    if data == legacy || data.join("settings.json").exists() || !legacy.exists() {
        return Ok(());
    }
    if !legacy.join("settings.json").exists() && !legacy.join("backups").exists() {
        return Ok(());
    }
    let settings = Settings::load(legacy)?;
    if settings.backup_root.is_none() && legacy.join("backups").exists() {
        relocate_backups(&legacy.join("backups"), &data.join("backups"))?;
    }
    persist_settings(data, &settings)
}

/// Call while holding the app's storage lock. Commit preferences only after verification.
pub fn update(data: &Path, mut next: Settings) -> Result<Settings> {
    if let Some(lang) = &next.language {
        if !LANGUAGES.contains(&lang.as_str()) {
            return Err(invalid("unsupported_language"));
        }
    }
    let old = Settings::load(data)?;
    if let Some(root) = &next.last_root {
        let root = super::scan(Path::new(root))?.root;
        next.last_root = Some(root.to_string_lossy().into_owned());
    }
    let destination = resolved(&next.backups(data))?;
    validate_roots(next.last_root.as_deref().map(Path::new), &destination)?;
    if old.backups(data) != destination {
        relocate_backups(&old.backups(data), &destination)?;
    } else if !old.setup_complete || old.backup_root != next.backup_root {
        fs::create_dir_all(&destination)?;
        let _probe = tempfile::NamedTempFile::new_in(&destination)?;
    }
    fs::create_dir_all(&destination)?;
    let _probe = tempfile::NamedTempFile::new_in(&destination)?;
    next.backup_root = next
        .backup_root
        .map(|_| destination.to_string_lossy().into_owned());
    next.version = 2;
    persist_settings(data, &next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    const FIXTURE: &[u8] = include_bytes!("../../../tests/fixtures/upstream-progress.sav");
    fn seed(data: &Path, slot: &Path) {
        fs::create_dir_all(slot).unwrap();
        fs::write(slot.join("progress.sav"), FIXTURE).unwrap();
        let mut bytes = FIXTURE.to_vec();
        let end = super::super::u32_at(&bytes, 8).unwrap() as usize;
        for offset in (40..end).step_by(8) {
            if super::super::u32_at(&bytes, offset).unwrap() == 0xa77921d7 {
                bytes[offset + 4..offset + 8].copy_from_slice(&55555u32.to_le_bytes());
                break;
            }
        }
        super::super::save(&data.join("backups"), slot, &fingerprint(FIXTURE), &bytes).unwrap();
    }
    #[test]
    fn legacy_settings_and_verified_migration_preserve_originals() {
        let temp = super::super::tests::canonical_tempdir();
        let data = temp.path().join("data");
        fs::create_dir_all(&data).unwrap();
        let slot = temp.path().join("save/profile/slot_00");
        seed(&data, &slot);
        fs::write(
            data.join("settings.json"),
            serde_json::to_vec(&serde_json::json!({"last_root": temp.path().join("save")}))
                .unwrap(),
        )
        .unwrap();
        let mut next = Settings::load(&data).unwrap();
        assert!(!next.setup_complete);
        next.language = Some("ja".into());
        next.setup_complete = true;
        next.backup_root = Some(temp.path().join("custom").to_string_lossy().into_owned());
        let saved = update(&data, next).unwrap();
        let old = super::super::list_backups(&data.join("backups"), &slot).unwrap();
        let new = super::super::list_backups(&saved.backups(&data), &slot).unwrap();
        assert_eq!(old.len(), 1);
        assert_eq!(old[0].fingerprint, new[0].fingerprint);
        assert_eq!(
            relocate_backups(&data.join("backups"), &saved.backups(&data)).unwrap(),
            0
        );
        let current = super::super::read_progress(&slot).unwrap();
        super::super::restore(
            &saved.backups(&data),
            &slot,
            &new[0].id,
            &fingerprint(&current),
        )
        .unwrap();
        assert_eq!(fs::read(slot.join("progress.sav")).unwrap(), FIXTURE);
    }
    #[test]
    fn failed_migration_does_not_commit_preferences() {
        let temp = super::super::tests::canonical_tempdir();
        let data = temp.path().join("data");
        let slot = temp.path().join("save/slot_00");
        seed(&data, &slot);
        let mut old = Settings {
            language: Some("en".into()),
            setup_complete: true,
            ..Default::default()
        };
        old = update(&data, old).unwrap();
        let record = super::super::list_backups(&data.join("backups"), &slot)
            .unwrap()
            .remove(0);
        let key = super::super::path_key(&slot);
        fs::write(
            data.join("backups")
                .join(key)
                .join(record.id)
                .join("progress.sav"),
            b"damaged",
        )
        .unwrap();
        let mut next = old;
        next.backup_root = Some(temp.path().join("new").to_string_lossy().into_owned());
        assert!(update(&data, next).is_err());
        assert!(Settings::load(&data).unwrap().backup_root.is_none());
    }
    #[test]
    fn first_setup_creates_default_backup_folder_and_persists_preferences() {
        let temp = super::super::tests::canonical_tempdir();
        let data = temp.path().join("Documents").join("TOTK Save Studio");
        let settings = Settings {
            language: Some("en".into()),
            setup_complete: true,
            ..Default::default()
        };
        update(&data, settings).unwrap();
        assert!(data.join("backups").is_dir());
        assert!(Settings::load(&data).unwrap().setup_complete);
    }

    #[test]
    fn legacy_default_backups_are_copied_and_custom_paths_preserved() {
        let temp = super::super::tests::canonical_tempdir();
        let legacy = temp.path().join("Roaming");
        let data = temp.path().join("Documents").join("TOTK Save Studio");
        let slot = temp.path().join("save/slot_00");
        seed(&legacy, &slot);
        persist_settings(
            &legacy,
            &Settings {
                language: Some("es_alt".into()),
                ..Default::default()
            },
        )
        .unwrap();
        migrate_legacy(&data, &legacy).unwrap();
        assert_eq!(
            Settings::load(&data).unwrap().language.as_deref(),
            Some("es_alt")
        );
        assert_eq!(
            super::super::list_backups(&data.join("backups"), &slot)
                .unwrap()
                .len(),
            1
        );
        assert_eq!(
            super::super::list_backups(&legacy.join("backups"), &slot)
                .unwrap()
                .len(),
            1
        );
        migrate_legacy(&data, &legacy).unwrap();
        let custom_legacy = temp.path().join("custom-legacy");
        let custom_data = temp.path().join("custom-data");
        let custom = temp.path().join("chosen").to_string_lossy().into_owned();
        persist_settings(
            &custom_legacy,
            &Settings {
                backup_root: Some(custom.clone()),
                ..Default::default()
            },
        )
        .unwrap();
        migrate_legacy(&custom_data, &custom_legacy).unwrap();
        assert_eq!(
            Settings::load(&custom_data).unwrap().backup_root.as_deref(),
            Some(custom.as_str())
        );
    }

    #[test]
    fn overlapping_paths_and_unknown_languages_are_rejected() {
        let temp = super::super::tests::canonical_tempdir();
        let root = temp.path();
        assert!(validate_roots(Some(root), &root.join("backups")).is_err());
        assert!(relocate_backups(root, &root.join("nested")).is_err());
        let settings = Settings {
            language: Some("bad".into()),
            ..Default::default()
        };
        assert!(update(root, settings).is_err());
    }
    #[test]
    fn conflicting_valid_record_keeps_the_previous_destination() {
        let temp = super::super::tests::canonical_tempdir();
        let data = temp.path().join("data");
        let slot = temp.path().join("save/slot_00");
        seed(&data, &slot);
        let old = update(
            &data,
            Settings {
                setup_complete: true,
                ..Default::default()
            },
        )
        .unwrap();
        let destination = temp.path().join("custom");
        relocate_backups(&old.backups(&data), &destination).unwrap();
        let backup = super::super::list_backups(&destination, &slot)
            .unwrap()
            .remove(0);
        let record = destination
            .join(super::super::path_key(&slot))
            .join(&backup.id);
        let mut bytes = fs::read(record.join("progress.sav")).unwrap();
        let last = bytes.len() - 1;
        bytes[last] ^= 1;
        let mut manifest = backup;
        manifest.fingerprint = fingerprint(&bytes);
        fs::write(record.join("progress.sav"), bytes).unwrap();
        fs::write(
            record.join("manifest.json"),
            serde_json::to_vec(&manifest).unwrap(),
        )
        .unwrap();
        let mut next = old.clone();
        next.backup_root = Some(destination.to_string_lossy().into_owned());
        let error = update(&data, next).unwrap_err();
        assert_eq!(error.to_string(), "backup_conflict");
        assert_eq!(Settings::load(&data).unwrap().backup_root, old.backup_root);
        assert_eq!(
            super::super::list_backups(&old.backups(&data), &slot)
                .unwrap()
                .len(),
            1
        );
    }
}

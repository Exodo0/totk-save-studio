use serde::Serialize;
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;
use totk_core::settings::{self, Settings};
use totk_core::{Backup, SaveReceipt, ScanResult, Slot};

struct Session {
    slot: PathBuf,
    fingerprint: String,
}
#[derive(Default)]
struct AppState {
    slots: HashMap<String, Slot>,
    sessions: HashMap<String, Session>,
    next_session: u64,
}
#[derive(Debug, Serialize)]
struct AppError {
    code: String,
    details: String,
}
type AppResult<T> = Result<T, AppError>;
impl From<&str> for AppError {
    fn from(code: &str) -> Self {
        Self {
            code: code.into(),
            details: String::new(),
        }
    }
}
fn message(error: impl std::fmt::Display) -> AppError {
    AppError {
        code: "operation_failed".into(),
        details: error.to_string(),
    }
}
fn core_error(error: totk_core::Error) -> AppError {
    let code = match &error {
        totk_core::Error::Conflict => "save_conflict",
        totk_core::Error::Io(e) if e.kind() == std::io::ErrorKind::PermissionDenied => {
            "permission_denied"
        }
        totk_core::Error::Invalid(reason)
            if [
                "absolute_path_required",
                "backup_save_overlap",
                "backup_overlap",
                "backup_invalid",
                "backup_conflict",
                "unsupported_language",
            ]
            .contains(&reason.as_str()) =>
        {
            reason
        }
        _ => "operation_failed",
    };
    AppError {
        code: code.into(),
        details: error.to_string(),
    }
}
fn backup_dir(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    let data = data_dir(app)?;
    let settings = Settings::load(&data).map_err(core_error)?;
    let path = settings.backups(&data);
    if settings.backup_root.is_some() && !path.is_dir() {
        return Err("backup_unavailable".into());
    }
    Ok(path)
}
#[derive(Serialize)]
struct SettingsView {
    #[serde(flatten)]
    settings: Settings,
    resolved_backup_root: String,
    default_backup_root: String,
}
fn settings_view(app: &tauri::AppHandle, settings: Settings) -> AppResult<SettingsView> {
    let root = settings
        .backups(&data_dir(app)?)
        .to_string_lossy()
        .into_owned();
    Ok(SettingsView {
        settings,
        resolved_backup_root: root,
        default_backup_root: data_dir(app)?
            .join("backups")
            .to_string_lossy()
            .into_owned(),
    })
}
fn data_dir(app: &tauri::AppHandle) -> AppResult<PathBuf> {
    #[cfg(target_os = "windows")]
    {
        Ok(app
            .path()
            .document_dir()
            .map_err(message)?
            .join("TOTK Save Studio"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        app.path().app_data_dir().map_err(message)
    }
}

#[tauri::command]
fn get_settings(
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<SettingsView> {
    let _guard = state.lock().map_err(message)?;
    #[cfg(target_os = "windows")]
    settings::migrate_legacy(
        &data_dir(&app)?,
        &app.path().app_data_dir().map_err(message)?,
    )
    .map_err(core_error)?;
    settings_view(&app, Settings::load(&data_dir(&app)?).map_err(core_error)?)
}
#[tauri::command]
async fn update_settings(
    settings: Settings,
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<SettingsView> {
    let _guard = state.lock().map_err(message)?;
    let saved = settings::update(&data_dir(&app)?, settings).map_err(core_error)?;
    settings_view(&app, saved)
}
fn local_label(settings: &Settings, key: &str) -> String {
    let dictionary = match settings.language.as_deref().unwrap_or("en") {
        "es" => include_str!("../../public/locales/es.json"),
        "es_alt" => include_str!("../../public/locales/es_alt.json"),
        "fr" => include_str!("../../public/locales/fr.json"),
        "fr_alt" => include_str!("../../public/locales/fr_alt.json"),
        "de" => include_str!("../../public/locales/de.json"),
        "it" => include_str!("../../public/locales/it.json"),
        "nl" => include_str!("../../public/locales/nl.json"),
        "ru" => include_str!("../../public/locales/ru.json"),
        "ja" => include_str!("../../public/locales/ja.json"),
        "ko" => include_str!("../../public/locales/ko.json"),
        "zh" => include_str!("../../public/locales/zh.json"),
        "zh_alt" => include_str!("../../public/locales/zh_alt.json"),
        _ => include_str!("../../public/locales/en.json"),
    };
    serde_json::from_str::<HashMap<String, String>>(dictionary)
        .ok()
        .and_then(|strings| strings.get(key).cloned())
        .unwrap_or_else(|| key.into())
}
async fn pick_folder(app: tauri::AppHandle, backups: bool) -> AppResult<Option<String>> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = Settings::load(&data_dir(&app)?).map_err(core_error)?;
        let mut dialog = app.dialog().file().set_title(local_label(
            &settings,
            if backups {
                "Backup folder"
            } else {
                "Save folder"
            },
        ));
        let initial = if backups {
            Some(
                settings
                    .backups(&data_dir(&app)?)
                    .to_string_lossy()
                    .into_owned(),
            )
        } else {
            settings.last_root
        };
        if let Some(initial) = initial {
            dialog = dialog.set_directory(initial);
        }
        dialog
            .blocking_pick_folder()
            .map(|p| {
                p.into_path()
                    .map(|v| v.to_string_lossy().into_owned())
                    .map_err(message)
            })
            .transpose()
    })
    .await
    .map_err(message)?
}
#[tauri::command]
async fn choose_root(app: tauri::AppHandle) -> AppResult<Option<String>> {
    pick_folder(app, false).await
}
#[tauri::command]
async fn choose_backup_root(app: tauri::AppHandle) -> AppResult<Option<String>> {
    pick_folder(app, true).await
}
#[tauri::command]
async fn scan_saves(
    root: String,
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<ScanResult> {
    let result = totk_core::scan(&PathBuf::from(root)).map_err(core_error)?;
    let mut state = state.lock().map_err(message)?;
    let settings = Settings::load(&data_dir(&app)?).map_err(core_error)?;
    settings::validate_roots(Some(&result.root), &settings.backups(&data_dir(&app)?))
        .map_err(core_error)?;
    state.slots = result
        .slots
        .iter()
        .map(|s| (s.id.clone(), s.clone()))
        .collect();
    Ok(result)
}

#[derive(Serialize)]
struct OpenSlot {
    session_id: String,
    fingerprint: String,
    bytes: Vec<u8>,
}
#[tauri::command]
async fn open_slot(slot_id: String, state: State<'_, Mutex<AppState>>) -> AppResult<OpenSlot> {
    let mut state = state.lock().map_err(message)?;
    let slot = state
        .slots
        .get(&slot_id)
        .ok_or_else(|| AppError::from("slot_missing"))?
        .path
        .clone();
    let bytes = totk_core::read_progress(&slot).map_err(core_error)?;
    let fingerprint = totk_core::fingerprint(&bytes);
    state.next_session += 1;
    let session_id = format!("session-{}", state.next_session);
    state.sessions.clear();
    state.sessions.insert(
        session_id.clone(),
        Session {
            slot,
            fingerprint: fingerprint.clone(),
        },
    );
    Ok(OpenSlot {
        session_id,
        fingerprint,
        bytes,
    })
}

#[tauri::command]
async fn save_slot(
    session_id: String,
    expected_fingerprint: String,
    bytes: Vec<u8>,
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<SaveReceipt> {
    let mut state = state.lock().map_err(message)?;
    let session = state
        .sessions
        .get_mut(&session_id)
        .ok_or_else(|| AppError::from("session_closed"))?;
    if session.fingerprint != expected_fingerprint {
        return Err("save_conflict".into());
    }
    let receipt = totk_core::save(
        &backup_dir(&app)?,
        &session.slot,
        &expected_fingerprint,
        &bytes,
    )
    .map_err(core_error)?;
    session.fingerprint = receipt.fingerprint.clone();
    Ok(receipt)
}

#[tauri::command]
fn close_slot(state: State<'_, Mutex<AppState>>) -> AppResult<()> {
    state.lock().map_err(message)?.sessions.clear();
    Ok(())
}

#[tauri::command]
async fn list_backups(
    slot_id: String,
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<Vec<Backup>> {
    let state = state.lock().map_err(message)?;
    let slot = &state
        .slots
        .get(&slot_id)
        .ok_or_else(|| AppError::from("slot_missing"))?
        .path;
    totk_core::list_backups(&backup_dir(&app)?, slot).map_err(core_error)
}

#[tauri::command]
async fn restore_backup(
    session_id: String,
    backup_id: String,
    expected_fingerprint: String,
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<SaveReceipt> {
    let mut state = state.lock().map_err(message)?;
    let session = state
        .sessions
        .get_mut(&session_id)
        .ok_or_else(|| AppError::from("session_closed"))?;
    if session.fingerprint != expected_fingerprint {
        return Err("save_conflict".into());
    }
    let receipt = totk_core::restore(
        &backup_dir(&app)?,
        &session.slot,
        &backup_id,
        &expected_fingerprint,
    )
    .map_err(core_error)?;
    session.fingerprint = receipt.fingerprint.clone();
    Ok(receipt)
}

#[tauri::command]
async fn export_file(
    name: String,
    bytes: Vec<u8>,
    app: tauri::AppHandle,
    state: State<'_, Mutex<AppState>>,
) -> AppResult<bool> {
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("export_too_large".into());
    }
    let name = PathBuf::from(name)
        .file_name()
        .unwrap_or_default()
        .to_string_lossy()
        .into_owned();
    let protected: Vec<PathBuf> = state
        .lock()
        .map_err(message)?
        .slots
        .values()
        .map(|s| s.path.join("progress.sav"))
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        let selected = app
            .dialog()
            .file()
            .set_title(local_label(
                &Settings::load(&data_dir(&app)?).map_err(core_error)?,
                "Export",
            ))
            .set_file_name(name)
            .blocking_save_file();
        if let Some(path) = selected {
            let path = path.into_path().map_err(message)?;
            // Exports may never bypass the slot's transaction/backup path.
            if fs::canonicalize(&path)
                .ok()
                .is_some_and(|v| protected.contains(&v))
            {
                return Err("export_active_save".into());
            }
            fs::write(path, bytes).map_err(message)?;
            Ok(true)
        } else {
            Ok(false)
        }
    })
    .await
    .map_err(message)?
}

#[tauri::command]
async fn open_external(url: String) -> AppResult<()> {
    if !(url.starts_with("https://") || url.starts_with("http://"))
        || url.chars().any(|c| c.is_whitespace() || c.is_control())
    {
        return Err("invalid_url".into());
    }
    #[cfg(target_os = "linux")]
    let result = std::process::Command::new("xdg-open").arg(&url).spawn();
    #[cfg(target_os = "macos")]
    let result = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(target_os = "windows")]
    let result = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn();
    result.map(|_| ()).map_err(message)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(Mutex::new(AppState::default()))
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_settings,
            choose_root,
            choose_backup_root,
            scan_saves,
            open_slot,
            save_slot,
            close_slot,
            list_backups,
            restore_backup,
            export_file,
            open_external
        ])
        .run(tauri::generate_context!())
        .expect("Could not start TOTK Save Studio");
}

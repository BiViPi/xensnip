use crate::asset::{AssetRegistry, AssetResolveResult};
use std::borrow::Cow;
use std::io::{ErrorKind, Write};
use std::path::{Component, Path, PathBuf};
use tauri::image::Image;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;

fn is_windows_reserved_stem(stem: &str) -> bool {
    let upper = stem.to_ascii_uppercase();
    matches!(
        upper.as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub(crate) fn validate_single_filename(filename: &str) -> Result<(), String> {
    if filename.trim().is_empty() {
        return Err("Export filename cannot be empty.".to_string());
    }
    if filename.contains('/') || filename.contains('\\') || filename.contains(':') {
        return Err("Export filename cannot contain path separators.".to_string());
    }

    let mut components = Path::new(filename).components();
    match (components.next(), components.next()) {
        (Some(Component::Normal(_)), None) => {}
        _ => return Err("Export filename must be a single filename segment.".to_string()),
    }

    let base_stem = filename.split('.').next().unwrap_or("");
    if is_windows_reserved_stem(base_stem) {
        return Err("Export filename uses a reserved Windows device name.".to_string());
    }

    Ok(())
}

pub(crate) fn resolve_safe_export_path(
    configured_export_folder: Option<&str>,
    folder_path: &str,
    filename: &str,
    prefer_exact_filename: bool,
) -> Result<PathBuf, String> {
    let configured = configured_export_folder
        .filter(|s| !s.trim().is_empty())
        .ok_or_else(|| "Export folder is not configured in settings.".to_string())?;

    let canonical_configured = std::fs::canonicalize(configured)
        .map_err(|e| format!("Configured export folder is invalid: {e}"))?;
    let canonical_target = std::fs::canonicalize(folder_path)
        .map_err(|e| format!("Target export folder is invalid: {e}"))?;

    if canonical_target != canonical_configured {
        return Err("Export destination must match the configured export folder.".to_string());
    }

    validate_single_filename(filename)?;

    let base_path = canonical_target.join(filename);
    if prefer_exact_filename {
        return Ok(base_path);
    }

    let stem = base_path.file_stem().unwrap_or_default().to_string_lossy();
    let extension = base_path.extension().unwrap_or_default().to_string_lossy();
    let suffix = if extension.is_empty() {
        String::new()
    } else {
        format!(".{extension}")
    };
    for counter in 1..=u32::MAX {
        let candidate = base_path.with_file_name(format!("{stem}-{counter:02}{suffix}"));
        match candidate.symlink_metadata() {
            Ok(_) => continue,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(candidate),
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("No available export filename.".into())
}

#[tauri::command]
pub fn asset_resolve(
    app_handle: AppHandle,
    asset_id: String,
    consumer: String,
) -> Result<AssetResolveResult, String> {
    let registry = app_handle.state::<AssetRegistry>();
    registry
        .resolve(&asset_id, &consumer)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn asset_release(
    app_handle: AppHandle,
    asset_id: String,
    consumer: String,
) -> Result<(), String> {
    let registry = app_handle.state::<AssetRegistry>();
    registry
        .release(&asset_id, &consumer)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn asset_read_png(app_handle: AppHandle, asset_id: String) -> Result<Response, String> {
    let registry = app_handle.state::<AssetRegistry>();
    registry
        .get_data(&asset_id)
        .map(|bytes| Response::new((*bytes).clone()))
        .ok_or_else(|| "Asset not found or already dropped.".to_string())
}

#[tauri::command]
pub fn clipboard_write_image(app_handle: AppHandle, request: Request<'_>) -> Result<(), String> {
    let png_bytes = read_image_payload(request.body())?;
    let decoded = image::load_from_memory(&png_bytes).map_err(|e| e.to_string())?;
    let rgba = decoded.to_rgba8();
    let image = Image::new_owned(rgba.into_raw(), decoded.width(), decoded.height());
    app_handle
        .clipboard()
        .write_image(&image)
        .map_err(|e| e.to_string())
}

pub(super) fn read_image_payload(body: &InvokeBody) -> Result<Cow<'_, [u8]>, String> {
    match body {
        InvokeBody::Raw(bytes) => Ok(Cow::Borrowed(bytes)),
        // Tauri serializes typed arrays to JSON if the WebView falls back to postMessage.
        InvokeBody::Json(value) => serde::Deserialize::deserialize(value)
            .map(Cow::Owned)
            .map_err(|_| "Expected a binary image payload.".into()),
    }
}

#[tauri::command]
pub async fn export_save_media(
    app_handle: AppHandle,
    bytes: Vec<u8>,
    folder_path: String,
    filename: String,
    prefer_exact_filename: Option<bool>,
) -> Result<bool, String> {
    let configured_folder = crate::settings::load_or_create_default(&app_handle).export_folder;
    let exact = prefer_exact_filename.unwrap_or(false);

    tauri::async_runtime::spawn_blocking(move || loop {
        let final_path =
            resolve_safe_export_path(configured_folder.as_deref(), &folder_path, &filename, exact)?;
        if exact {
            return std::fs::write(final_path, &bytes)
                .map(|()| true)
                .map_err(|e| e.to_string());
        }
        match std::fs::File::create_new(final_path) {
            Ok(mut file) => {
                return file
                    .write_all(&bytes)
                    .map(|()| true)
                    .map_err(|e| e.to_string());
            }
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn select_export_folder(app_handle: AppHandle) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let maybe_path = app_handle.dialog().file().blocking_pick_folder();

        match maybe_path {
            Some(path) => Ok(Some(
                path.into_path()
                    .map_err(|_| "Invalid path".to_string())?
                    .to_string_lossy()
                    .into_owned(),
            )),
            None => Ok(None),
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_raw_image_bytes_and_webview_fallback() {
        let raw = InvokeBody::Raw(vec![0, 128, 255]);
        assert!(matches!(read_image_payload(&raw), Ok(Cow::Borrowed(_))));
        let fallback = InvokeBody::Json(serde_json::json!([0, 128, 255]));
        assert_eq!(
            read_image_payload(&fallback).unwrap().as_ref(),
            &[0, 128, 255]
        );
        let invalid = InvokeBody::Json(serde_json::json!([256]));
        assert!(read_image_payload(&invalid).is_err());
    }

    fn create_temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("xensnip_asset_{name}_{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolve_safe_export_path_rejects_unconfigured_or_mismatched_folder() {
        let configured = create_temp_dir("configured");
        let other = create_temp_dir("other");
        let configured_str = configured.to_string_lossy().into_owned();
        let other_str = other.to_string_lossy().into_owned();

        assert!(resolve_safe_export_path(None, &configured_str, "shot.png", false).is_err());
        assert!(
            resolve_safe_export_path(Some(&configured_str), &other_str, "shot.png", false).is_err()
        );

        let _ = std::fs::remove_dir_all(&configured);
        let _ = std::fs::remove_dir_all(&other);
    }

    #[test]
    fn resolve_safe_export_path_rejects_traversal_and_reserved_names() {
        let dir = create_temp_dir("traversal");
        let dir_str = dir.to_string_lossy().into_owned();

        for bad_name in [
            "../evil.png",
            "..\\evil.png",
            "sub/evil.png",
            "sub\\evil.png",
            "C:\\evil.png",
            "..",
            ".",
            "",
            "CON.png",
            "nul",
            "COM1.jpg",
            "LPT9.png",
        ] {
            assert!(
                resolve_safe_export_path(Some(&dir_str), &dir_str, bad_name, false).is_err(),
                "expected rejection for '{bad_name}'"
            );
        }

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolve_safe_export_path_formats_extensionless_collisions_and_honors_exact_overwrite() {
        let dir = create_temp_dir("collision");
        let dir_str = dir.to_string_lossy().into_owned();
        let canonical = std::fs::canonicalize(&dir).unwrap();

        std::fs::write(canonical.join("capture"), b"old").unwrap();
        std::fs::write(canonical.join("capture-01"), b"numbered").unwrap();

        let numbered =
            resolve_safe_export_path(Some(&dir_str), &dir_str, "capture", false).unwrap();
        assert_eq!(
            numbered.file_name().unwrap().to_string_lossy(),
            "capture-02"
        );

        let exact = resolve_safe_export_path(Some(&dir_str), &dir_str, "capture", true).unwrap();
        assert_eq!(exact.file_name().unwrap().to_string_lossy(), "capture");

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unnamed_exports_start_at_one_and_skip_existing_paths_per_extension() {
        let dir = create_temp_dir("numbered-export");
        let dir_str = dir.to_string_lossy().into_owned();
        std::fs::write(dir.join("capture.png"), b"old").unwrap();
        std::fs::write(dir.join("capture (1).png"), b"old").unwrap();
        for number in 1..=99 {
            std::fs::write(dir.join(format!("capture-{number:02}.png")), b"old").unwrap();
        }
        let name_for = |filename| {
            resolve_safe_export_path(Some(&dir_str), &dir_str, filename, false)
                .unwrap()
                .file_name()
                .unwrap()
                .to_owned()
        };
        assert_eq!(name_for("capture.png"), "capture-100.png");
        assert_eq!(name_for("capture.jpg"), "capture-01.jpg");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

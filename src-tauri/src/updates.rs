use sha2::{Digest, Sha256};
use std::sync::Mutex;
use tauri_plugin_updater::{Update, UpdaterExt};

#[derive(Default)]
pub struct PreparedUpdate(Mutex<Option<(Update, Vec<u8>)>>);

#[derive(serde::Serialize)]
pub struct UpdateInfo {
    version: String,
    size: u64,
    sha256: String,
}

fn metadata(update: &Update) -> Result<UpdateInfo, String> {
    let invalid = || "更新清单与 Windows x64 安装包不匹配".to_string();
    let version = update.version.to_string();
    let asset = format!("BoxVisual-v{version}-Windows-x64-setup.exe");
    let url = format!("https://github.com/zhangweixsw/BoxVisual/releases/download/v{version}/{asset}");
    if update.download_url.as_str() != url || update.signature.is_empty() {
        return Err(invalid());
    }
    let platform = &update.raw_json["platforms"]["windows-x86_64"];
    let size = platform["size"].as_u64().filter(|n| (1..=500_000_000).contains(n)).ok_or_else(invalid)?;
    let sha256 = platform["sha256"].as_str()
        .filter(|value| value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(invalid)?
        .to_ascii_lowercase();
    Ok(UpdateInfo { version, size, sha256 })
}

async fn available(app: &tauri::AppHandle) -> Result<Option<Update>, String> {
    let updater = app.updater_builder()
        .timeout(std::time::Duration::from_secs(90))
        .build()
        .map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_update(app: tauri::AppHandle) -> Result<Option<UpdateInfo>, String> {
    available(&app).await?.as_ref().map(metadata).transpose()
}

#[tauri::command]
pub async fn prepare_update(
    app: tauri::AppHandle,
    prepared: tauri::State<'_, PreparedUpdate>,
    version: String,
    sha256: String,
) -> Result<(), String> {
    let update = available(&app).await?.ok_or("此更新已不可用，请重新检查")?;
    let info = metadata(&update)?;
    if info.version != version || info.sha256 != sha256 {
        return Err("发布版本已变化，请重新检查".into());
    }
    // Tauri verifies the release signature before returning the bytes.
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    if bytes.len() as u64 != info.size || format!("{:x}", Sha256::digest(&bytes)) != info.sha256 {
        return Err("安装包大小或 SHA-256 校验失败".into());
    }
    *prepared.0.lock().map_err(|e| e.to_string())? = Some((update, bytes));
    Ok(())
}

#[tauri::command]
pub async fn install_update(
    prepared: tauri::State<'_, PreparedUpdate>,
    version: String,
) -> Result<(), String> {
    let (update, bytes) = prepared.0.lock().map_err(|e| e.to_string())?
        .take().ok_or("请重新下载更新")?;
    if update.version.to_string() != version {
        return Err("待安装版本已变化，请重新检查".into());
    }
    update.install(bytes).map_err(|e| e.to_string())
}

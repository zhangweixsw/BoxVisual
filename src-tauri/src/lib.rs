mod bridge;
mod ai;
mod updates;
#[tauri::command]
async fn save_project_atomic(path: String, contents: String) -> Result<(), String> {
    use std::io::Write;
    if contents.len() > 20_000_000 {
        return Err("工程文件超过 20 MB".into());
    }
    let document: serde_json::Value = serde_json::from_str(&contents).map_err(|e| e.to_string())?;
    if document.get("format").and_then(|v| v.as_str()) != Some("boxvisual") {
        return Err("不是 BoxVisual 工程".into());
    }
    let target = std::path::PathBuf::from(&path);
    if target.extension().and_then(|e| e.to_str()) != Some("boxvisual") {
        return Err("工程扩展名必须为 .boxvisual".into());
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| e.to_string())?
        .as_nanos();
    let temp = target.with_extension(format!("boxvisual.{stamp}.tmp"));
    let result = (|| -> std::io::Result<()> {
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&temp)?;
        file.write_all(contents.as_bytes())?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temp, &target)?;
        Ok(())
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&temp);
    }
    result.map_err(|e| e.to_string())
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run(){use tauri::Manager;tauri::Builder::default().plugin(tauri_plugin_single_instance::init(|app,_,_|{if let Some(w)=app.get_webview_window("main"){let _=w.show();let _=w.unminimize();let _=w.set_focus();}})).plugin(tauri_plugin_dialog::init()).plugin(tauri_plugin_fs::init()).plugin(tauri_plugin_updater::Builder::new().build()).manage(updates::PreparedUpdate::default()).invoke_handler(tauri::generate_handler![save_project_atomic,updates::check_update,updates::prepare_update,updates::install_update,ai::ai_service,bridge::bridge_initialize,bridge::bridge_setup,bridge::bridge_pull,bridge::bridge_next,bridge::bridge_ack,bridge::bridge_send]).run(tauri::generate_context!()).expect("BoxVisual 启动失败");}

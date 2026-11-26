use std::{fs,path::PathBuf,process::Command};
use serde_json::Value;
fn root()->Result<PathBuf,String>{let p=PathBuf::from(std::env::var("LOCALAPPDATA").map_err(|e|e.to_string())?).join("BoxVisual/IllustratorBridge");fs::create_dir_all(p.join("inbox")).map_err(|e|e.to_string())?;Ok(p)}
fn setup()->Result<PathBuf,String>{let p=root()?;for (name,text) in [
 ("SendToBoxVisual.jsx",include_str!("../../illustrator-bridge/SendToBoxVisual.jsx")),
 ("ReceiveFromBoxVisual.jsx",include_str!("../../illustrator-bridge/ReceiveFromBoxVisual.jsx")),
 ("RunBridge.ps1",include_str!("../../illustrator-bridge/RunBridge.ps1")),
 ("InstallMenu.ps1",include_str!("../../illustrator-bridge/InstallMenu.ps1")),
 ("Configure.ps1",include_str!("../../illustrator-bridge/Configure.ps1"))]{let content=if name.ends_with(".ps1"){format!("\u{feff}{}",text)}else{text.to_owned()};let text=content.as_str();if fs::read_to_string(p.join(name)).ok().as_deref()!=Some(text){fs::write(p.join(name),text).map_err(|e|e.to_string())?;}}
 fs::write(p.join("boxvisual-path.txt"),std::env::current_exe().map_err(|e|e.to_string())?.to_string_lossy().as_bytes()).map_err(|e|e.to_string())?;Ok(p)}
fn run(script:&str,data:Option<&std::path::Path>)->Result<String,String>{
 let p=setup()?;let mut cmd=Command::new("powershell.exe");
 cmd.args(["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File"]).arg(p.join("RunBridge.ps1")).arg("-Script").arg(p.join(script));if let Some(d)=data{cmd.arg("-Data").arg(d);}
 #[cfg(windows)] {use std::os::windows::process::CommandExt;cmd.creation_flags(0x08000000);}
 let stamp=std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos();let output=p.join(format!("run-{stamp}.log"));let error=p.join(format!("run-{stamp}.error.log"));cmd.stdout(fs::File::create(&output).map_err(|e|e.to_string())?).stderr(fs::File::create(&error).map_err(|e|e.to_string())?);let mut child=cmd.spawn().map_err(|e|e.to_string())?;
 for _ in 0..1200{if let Some(status)=child.try_wait().map_err(|e|e.to_string())?{if !status.success(){return Err(format!("Illustrator 调用失败：{}",fs::read_to_string(&error).unwrap_or_default()));}return Ok(fs::read_to_string(&output).unwrap_or_default().trim().into());}std::thread::sleep(std::time::Duration::from_millis(100));}
 let _=child.kill();Err("Illustrator 调用超时，请关闭 Illustrator 中的对话框后重试；工程未改变".into())
}
#[tauri::command]
pub async fn bridge_setup()->Result<String,String>{tauri::async_runtime::spawn_blocking(||{let p=setup()?;let mut cmd=Command::new("powershell.exe");cmd.args(["-NoProfile","-ExecutionPolicy","Bypass","-File"]).arg(p.join("Configure.ps1"));#[cfg(windows)]{use std::os::windows::process::CommandExt;cmd.creation_flags(0x08000000);}let out=cmd.output().map_err(|e|e.to_string())?;if !out.status.success(){return Err(String::from_utf8_lossy(&out.stderr).into());}Ok(format!("{}\n{}",p.display(),String::from_utf8_lossy(&out.stdout)))}).await.map_err(|e|e.to_string())?}
#[tauri::command]
pub fn bridge_initialize()->Result<(),String>{setup().map(|_|())}
#[tauri::command]
pub async fn bridge_pull()->Result<String,String>{tauri::async_runtime::spawn_blocking(||run("SendToBoxVisual.jsx",None)).await.map_err(|e|e.to_string())?}
#[tauri::command]
pub fn bridge_next()->Result<Option<Value>,String>{let p=root()?;let mut entries=fs::read_dir(p.join("inbox")).map_err(|e|e.to_string())?.filter_map(Result::ok).map(|e|e.path()).filter(|p|p.extension().and_then(|x|x.to_str())==Some("json")).collect::<Vec<_>>();entries.sort();for file in entries{if file.with_extension("ack").exists(){continue;}let meta=fs::metadata(&file).map_err(|e|e.to_string())?;if meta.len()>20_000_000{return Err("联动任务超过20MB".into());}let text=fs::read_to_string(&file).map_err(|e|e.to_string())?;let v:Value=serde_json::from_str(text.trim_start_matches('\u{feff}')).map_err(|e|e.to_string())?;if v["id"].as_str()!=file.file_stem().and_then(|s|s.to_str()){return Err("联动任务ID不匹配".into());}return Ok(Some(v));}Ok(None)}
#[tauri::command]
pub fn bridge_ack(id:String,status:String)->Result<(),String>{if id.is_empty()||id.len()>100||!id.chars().all(|c|c.is_ascii_alphanumeric()||c=='-'||c=='_'){return Err("任务ID无效".into());}fs::write(root()?.join("inbox").join(id).with_extension("ack"),status).map_err(|e|e.to_string())}
#[tauri::command]
pub async fn bridge_send(data:Value)->Result<String,String>{
 if data["protocol"]!=1||!data["paths"].is_array(){return Err("发送数据格式无效".into());}let text=serde_json::to_string(&data).map_err(|e|e.to_string())?;if text.len()>20_000_000{return Err("发送数据超过20MB".into());}
 tauri::async_runtime::spawn_blocking(move||{let p=setup()?.join(format!("out-{}.json",std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_millis()));fs::write(&p,text).map_err(|e|e.to_string())?;run("ReceiveFromBoxVisual.jsx",Some(&p))}).await.map_err(|e|e.to_string())?
}

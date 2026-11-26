use serde_json::Value;
use std::{fs,io::Write,process::{Command,Stdio},time::{SystemTime,UNIX_EPOCH,Duration,Instant}};
#[tauri::command]
pub async fn ai_service(request:Value)->Result<Value,String>{
 let text=serde_json::to_vec(&request).map_err(|_|"请求格式无效")?;
 if text.len()>4_000_000{return Err("AI 请求超过 4MB，请分批识别".into())}
 tauri::async_runtime::spawn_blocking(move||{
  let root=std::env::temp_dir().join("BoxVisual-AI");fs::create_dir_all(&root).map_err(|_|"无法创建 AI 临时目录")?;
  let id=SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_|"系统时间无效")?.as_nanos();
  let script=root.join(format!("service-{id}.ps1"));let out=root.join(format!("out-{id}"));let err=root.join(format!("err-{id}"));
  let result=(||->Result<Value,String>{
   fs::write(&script,format!("\u{feff}{}",include_str!("ai-service.ps1").trim_start_matches('\u{feff}'))).map_err(|_|"无法写入 AI 服务脚本")?;
   let mut cmd=Command::new("powershell.exe");cmd.args(["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File"]).arg(&script).stdin(Stdio::piped()).stdout(fs::File::create(&out).map_err(|_|"无法创建响应文件")?).stderr(fs::File::create(&err).map_err(|_|"无法创建错误文件")?);
   #[cfg(windows)]{use std::os::windows::process::CommandExt;cmd.creation_flags(0x08000000);}
   let mut child=cmd.spawn().map_err(|_|"无法启动 AI 服务")?;
   child.stdin.take().ok_or("无法写入请求")?.write_all(&text).map_err(|_|"无法写入请求")?;
   let start=Instant::now();
   loop{
    if let Some(status)=child.try_wait().map_err(|_|"无法读取服务状态")?{
     if !status.success(){return Err(fs::read_to_string(&err).unwrap_or_else(|_|"AI 服务失败".into()))}
     if fs::metadata(&out).map_err(|_|"没有返回结果")?.len()>1_000_000{return Err("返回内容超过限制".into())}
     return serde_json::from_slice(&fs::read(&out).map_err(|_|"无法读取结果")?).map_err(|_|"服务返回的不是有效 JSON".into());
    }
    if start.elapsed()>Duration::from_secs(105){let _=child.kill();let _=child.wait();return Err("AI 请求超时，请稍后重试".into())}
    std::thread::sleep(Duration::from_millis(100));
   }
  })();
  for p in [&script,&out,&err]{let _=fs::remove_file(p);}result
 }).await.map_err(|_|"AI 服务任务失败".to_string())?
}

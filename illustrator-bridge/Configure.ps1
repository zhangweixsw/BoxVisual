$ErrorActionPreference='Stop'
$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$bridge=Join-Path $env:LOCALAPPDATA 'BoxVisual/IllustratorBridge'
$shell=New-Object -ComObject WScript.Shell
$shortcut=$shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) '发送刀模到 BoxVisual.lnk'))
$shortcut.TargetPath=Join-Path $env:SystemRoot 'System32/WindowsPowerShell/v1.0/powershell.exe'
$shortcut.Arguments='-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "'+(Join-Path $bridge 'RunBridge.ps1')+'" -Script "'+(Join-Path $bridge 'SendToBoxVisual.jsx')+'"'
$shortcut.WindowStyle=7
$shortcut.Save()
try { & (Join-Path $bridge 'InstallMenu.ps1') } catch { Write-Output '桌面发送快捷方式已创建。Illustrator 菜单脚本安装需要管理员权限，可对 InstallMenu.ps1 使用管理员运行；也可用 文件 > 脚本 > 其他脚本 运行 SendToBoxVisual.jsx。' }

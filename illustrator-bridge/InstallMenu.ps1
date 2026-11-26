$ErrorActionPreference='Stop'
$bridge=Join-Path $env:LOCALAPPDATA 'BoxVisual/IllustratorBridge'
# Detect all installed Illustrator language presets; copying may require an administrator.
$adobe=Join-Path $env:ProgramFiles 'Adobe'
$targets=Get-ChildItem -LiteralPath $adobe -Directory | Where-Object Name -like 'Adobe Illustrator*' | ForEach-Object { Get-ChildItem -LiteralPath (Join-Path $_.FullName 'Presets') -Directory -ErrorAction SilentlyContinue }
$count=0
foreach($target in $targets){foreach($name in @('Scripts','脚本')){$scripts=Join-Path $target.FullName $name;if(Test-Path -LiteralPath $scripts){Copy-Item -LiteralPath (Join-Path $bridge 'SendToBoxVisual.jsx') -Destination (Join-Path $scripts 'Send to BoxVisual.jsx') -Force;$count++}}}
if(!$count){throw '未找到 Illustrator 脚本目录，可使用桌面快捷方式发送'}
Write-Host '安装完成。重启 Illustrator 后，在 文件 > 脚本 中选择 Send to BoxVisual。'

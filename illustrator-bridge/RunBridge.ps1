param([Parameter(Mandatory=$true)][string]$Script,[string]$Data)
$ErrorActionPreference='Stop'
$OutputEncoding=[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$ai = New-Object -ComObject Illustrator.Application
if ($Data) { $ai.DoJavaScriptFile($Script, @($Data)) } else { $ai.DoJavaScriptFile($Script) }

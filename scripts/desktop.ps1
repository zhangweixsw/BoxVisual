param([ValidateSet('dev','build','test')][string]$Mode='dev')
$ErrorActionPreference='Stop'
$workspaceRoot=Split-Path $PSScriptRoot -Parent
Set-Location -LiteralPath $workspaceRoot
$localCargo=Join-Path $workspaceRoot '.tools/cargo'
$localRustup=Join-Path $workspaceRoot '.tools/rustup'
if(Test-Path -LiteralPath $localCargo){$env:CARGO_HOME=$localCargo;$env:RUSTUP_HOME=$localRustup;$env:PATH=(Join-Path $localCargo 'bin')+';'+$env:PATH}
if(-not(Get-Command cargo -ErrorAction SilentlyContinue)){throw 'Rust is required. Install from https://rustup.rs or configure .tools/cargo and .tools/rustup.'}
if($Mode -eq 'dev'){npm run desktop}
elseif($Mode -eq 'build'){npm run package}
else{cargo test --manifest-path src-tauri/Cargo.toml}
exit $LASTEXITCODE

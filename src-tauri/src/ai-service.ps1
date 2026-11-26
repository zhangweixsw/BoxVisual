$ErrorActionPreference='Stop'
$env:PSModulePath=Join-Path $PSHOME 'Modules'
[Console]::InputEncoding=New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding=New-Object System.Text.UTF8Encoding($false)
function ApiBase([string]$endpoint) {
 $u=[Uri]$endpoint
 if(-not $u.IsAbsoluteUri -or ($u.Scheme -ne 'https' -and -not ($u.Scheme -eq 'http' -and $u.IsLoopback)) -or $u.UserInfo -or $u.Query -or $u.Fragment){throw '接口必须使用 HTTPS，或本机 HTTP；地址中不可包含密钥、查询参数。'}
 $path=$u.AbsolutePath.TrimEnd('/') -replace '/(chat/completions|models)$',''
 return $u.GetLeftPart([UriPartial]::Authority)+$path
}
function CredentialScope([string]$endpoint) {return (ApiBase $endpoint) -replace '/v1$',''}
try {
 $request=[Console]::In.ReadToEnd() | ConvertFrom-Json
 $root=Join-Path $env:LOCALAPPDATA 'BoxVisual\AI'
 [IO.Directory]::CreateDirectory($root) | Out-Null
 $keyFile=Join-Path $root 'credential.dpapi'
 $base=ApiBase $request.endpoint
 if($request.action -eq 'delete'){if(Test-Path -LiteralPath $keyFile){Remove-Item -LiteralPath $keyFile};[Console]::Write('{"ok":true}');exit 0}
 if($request.action -eq 'save') {
  if(-not $request.key -or $request.key.Length -gt 4096){throw '请输入有效的 API Key。'}
  $sealed=ConvertTo-SecureString -String ($request | Select-Object endpoint,key | ConvertTo-Json -Compress) -AsPlainText -Force | ConvertFrom-SecureString
  [IO.File]::WriteAllText($keyFile,$sealed)
  [Console]::Write('{"ok":true}');exit 0
 }
 if($request.action -ne 'analyze' -and $request.action -ne 'models'){throw '无效操作。'}
 if(-not (Test-Path -LiteralPath $keyFile)){throw '请先保存此接口的 API Key。'}
 $secret=Get-Content -LiteralPath $keyFile -Raw | ConvertTo-SecureString
 $bstr=[Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
 try{$credential=[Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) | ConvertFrom-Json}finally{[Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)}
 if((CredentialScope $credential.endpoint) -cne (CredentialScope $request.endpoint)){throw '接口已更改，请为新接口重新保存密钥。'}
 $headers=@{Authorization='Bearer '+$credential.key}
 $uri=if($request.action -eq 'models'){$base+'/models'}else{$base+'/chat/completions'}
 $method=if($request.action -eq 'models'){'Get'}else{'Post'}
 $params=@{Uri=$uri;Method=$method;Headers=$headers;UseBasicParsing=$true;TimeoutSec=90;MaximumRedirection=0}
 if($method -eq 'Post'){$params.ContentType='application/json; charset=utf-8';$params.Body=[Text.Encoding]::UTF8.GetBytes(($request.body | ConvertTo-Json -Depth 50 -Compress))}
 try{$response=Invoke-WebRequest @params}catch{
  $status=0;if($_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode}
  if($request.action -eq 'models' -and $status -eq 404 -and ([Uri]$base).AbsolutePath -eq '/'){
   $base=$base+'/v1';$params.Uri=$base+'/models'
   try{$response=Invoke-WebRequest @params;$status=200}catch{$status=0;if($_.Exception.Response){$status=[int]$_.Exception.Response.StatusCode}}
  }
  if($status -ne 200){
   if($status -eq 401 -or $status -eq 403){throw '认证失败，请检查 API Key 和模型权限。'}
   if($status -eq 429){throw '服务限流或额度不足，请稍后重试。'}
   if($status -eq 404){throw '接口不存在（HTTP 404）。请填写服务根地址或 /v1 地址，点击检测可用模型；也可手动输入模型。'}
   if($status -eq 400 -or $status -eq 422){throw '请求格式或模型能力不匹配（HTTP 400/422）。请检测模型，确认它支持图片输入及聊天接口。'}
   throw "AI 服务请求失败（HTTP $status），请检查接口、网络和模型名。"
  }
 }
 # JSON is UTF-8 even when Content-Type omits charset. Windows PowerShell's
 # Content string may have already decoded it as a legacy single-byte charset.
 $response.RawContentStream.Position=0
 $decoder=[IO.StreamReader]::new($response.RawContentStream,[Text.UTF8Encoding]::new($false,$true),$true)
 try{$responseText=$decoder.ReadToEnd()}finally{$decoder.Dispose()}
 if($responseText.Length -gt 1000000){throw '模型返回内容过大，请减少发送范围。'}
 if($request.action -eq 'models'){
  $parsed=$responseText | ConvertFrom-Json
  if($null -eq $parsed.data){throw '服务没有返回模型列表，可切换手动输入。'}
  [Console]::Write((@{baseUrl=$base;data=@($parsed.data)}|ConvertTo-Json -Depth 30 -Compress))
 }else{[Console]::Write($responseText)}
} catch {[Console]::Error.Write($_.Exception.Message);exit 1}

# BoxVisual Windows 更新发行

官方安装包使用 Tauri 更新签名。私钥由维护者保管，公开验证密钥在 `src-tauri/tauri.conf.json`。继续发行时需要沿用同一把私钥。给分支或衍生项目配置在线更新时，请使用自己的发布地址和密钥。

1. 同步版本号并运行 `npm ci`、`npm test`。
2. 注入 `TAURI_SIGNING_PRIVATE_KEY` 及对应密码，构建 Windows x64 NSIS 安装包。官方安装包使用以下 Tauri 配置覆盖文件启用更新签名和 WebView2 引导安装器。密钥和密码应由本机私密配置或 CI 凭据注入。

   ```json
   {
     "bundle": {
       "createUpdaterArtifacts": true,
       "windows": { "webviewInstallMode": { "type": "embedBootstrapper", "silent": true } }
     }
   }
   ```

3. 发布文件命名为 `BoxVisual-v<版本>-Windows-x64-setup.exe`，生成 SHA-256 和字节数。更新资源 URL 使用该文件在版本标签下的 GitHub Release 地址。
4. 创建 `latest.json`，顶层包含 `version` 和 `platforms`，后者的 `windows-x86_64` 项包含 `url`、`signature`（签名文件原文）、`sha256` 和 `size`（字节数整数）。
5. 先以草稿上传安装包、签名、摘要与清单，再正式发布并标为 Latest。确认匿名用户可下载并核对摘要。用前一版测试发现、下载、确认和安装，并在官网替换当前下载入口。

# 打包酒店服务平台 PC / 移动端安装包。
# 用法：
#   powershell -File scripts\pack-apps.ps1
#   powershell -File scripts\pack-apps.ps1 -Target pc -ApiBaseUrl http://192.168.1.23:3000
#   powershell -File scripts\pack-apps.ps1 -Target mobile -ApiBaseUrl http://192.168.1.23:3000
#   powershell -File scripts\pack-apps.ps1 -Target both -ApiBaseUrl http://192.168.1.23:3000
#   powershell -File scripts\pack-apps.ps1 -Target both -ApiBaseUrl https://karashotel.com -Release

param(
  [ValidateSet("ask", "pc", "mobile", "both")]
  [string]$Target = "ask",
  [string]$ApiBaseUrl = "",
  [switch]$NonInteractive,
  [switch]$Release
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $ProjectRoot "dist-packages"
$OutDir = $DistDir
$PackRoot = $DistDir
$PackDir = $null
$DesktopDir = Join-Path $ProjectRoot "apps\desktop"
$MobileDir = Join-Path $ProjectRoot "apps\mobile"

function Get-PackOutputDir {
  if ($script:PackDir) { return $script:PackDir }
  New-Item -ItemType Directory -Force -Path $PackRoot | Out-Null
  $prefix = "HotelAISystem"
  $stamp = Get-Date -Format "yyyyMMdd_HHmmss"
  $name = "{0}_{1}" -f $prefix, $stamp
  $dir = Join-Path $PackRoot $name
  $n = 1
  while (Test-Path $dir) {
    $dir = Join-Path $PackRoot ("{0}_{1}" -f $name, $n)
    $n++
  }
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  $script:PackDir = $dir
  Write-Host "本次产物目录: $dir" -ForegroundColor Cyan
  return $dir
}

function Write-Step([string]$Text) {
  Write-Host ""
  Write-Host "== $Text ==" -ForegroundColor Cyan
}

function Copy-DisplayNames {
  $src = Join-Path $PSScriptRoot "app-display-names.json"
  Copy-Item $src (Join-Path $DesktopDir "display-names.json") -Force
}

function Fetch-BrandIcon([string]$ServerUrl, [string]$PngPath, [string]$IcoPath) {
  Ensure-Command "node"
  $args = @((Join-Path $PSScriptRoot "fetch-brand-icon.mjs"), "--api", $ServerUrl, "--png", $PngPath)
  if ($IcoPath) { $args += @("--ico", $IcoPath) }
  & node @args
}

function Apply-AndroidAppNames {
  Ensure-Command "node"
  & node (Join-Path $PSScriptRoot "apply-android-app-names.mjs")
  if ($LASTEXITCODE -ne 0) { throw "写入多语言应用名失败" }
}

function Get-LanApiUrl {
  $ip = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
      $_.IPAddress -like "192.168.*" -or
      $_.IPAddress -like "10.*" -or
      $_.IPAddress -match "^172\.(1[6-9]|2[0-9]|3[0-1])\."
    } |
    Select-Object -First 1 -ExpandProperty IPAddress
  if ($ip) { return "http://${ip}:3000" }
  return "http://127.0.0.1:3000"
}

function Normalize-ApiUrl([string]$Value) {
  $text = $Value.Trim().TrimEnd("/")
  if (-not $text) { throw "请填写服务器地址" }
  $uri = [Uri]$text
  if ($uri.Scheme -ne "http" -and $uri.Scheme -ne "https") {
    throw "服务器地址必须以 http:// 或 https:// 开头"
  }
  return $uri.GetLeftPart([System.UriPartial]::Authority)
}

function Find-Jdk17 {
  $candidates = @()
  if ($env:JAVA_HOME) { $candidates += $env:JAVA_HOME }
  $candidates += @(
    Get-ChildItem "C:\Program Files\Microsoft" -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like "jdk-17*" } |
      ForEach-Object { $_.FullName }
  )
  $candidates += @(
    Get-ChildItem "C:\Program Files\Java" -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like "jdk-17*" } |
      ForEach-Object { $_.FullName }
  )
  $candidates += @(
    Get-ChildItem "C:\Program Files\Eclipse Adoptium" -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like "jdk-17*" } |
      ForEach-Object { $_.FullName }
  )
  foreach ($path in $candidates) {
    if (-not $path -or -not (Test-Path (Join-Path $path "bin\java.exe"))) { continue }
    # JAVA_HOME 可能指向别的版本（例如 Java 8），Gradle 用它会直接失败
    $release = Join-Path $path "release"
    if ((Test-Path $release) -and ((Get-Content $release -Raw) -match 'JAVA_VERSION="17')) { return $path }
  }
  return $null
}

function Find-AndroidSdk {
  foreach ($path in @($env:ANDROID_HOME, $env:ANDROID_SDK_ROOT, "C:\Android", "$env:LOCALAPPDATA\Android\Sdk")) {
    if ($path -and (Test-Path (Join-Path $path "platform-tools"))) { return $path }
  }
  return $null
}

function Ensure-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) {
    throw "找不到 $Name，请先安装后再打包"
  }
}

function Invoke-Pnpm([string[]]$PnpmArgs) {
  & pnpm @PnpmArgs
  if ($LASTEXITCODE -ne 0) { throw "命令失败: pnpm $($PnpmArgs -join ' ')" }
}

function Ensure-ElectronRuntime {
  $electronDir = Join-Path $DesktopDir "node_modules\electron"
  $electronExe = Join-Path $electronDir "dist\electron.exe"
  if (Test-Path $electronExe) { return }
  $installJs = Join-Path $electronDir "install.js"
  if (-not (Test-Path $installJs)) { throw "还没有安装 Electron，请先在 Project 目录执行 pnpm install" }
  Write-Host "正在下载 Electron 运行时…"
  Push-Location $electronDir
  try {
    & node .\install.js
  } finally {
    Pop-Location
  }
  if (-not (Test-Path $electronExe)) {
    $pkg = Get-Content (Join-Path $electronDir "package.json") -Raw | ConvertFrom-Json
    $zip = Get-ChildItem (Join-Path $env:LOCALAPPDATA "electron\Cache") -Recurse -Filter "electron-v$($pkg.version)-win32-x64.zip" -ErrorAction SilentlyContinue |
      Select-Object -First 1
    if ($zip) {
      New-Item -ItemType Directory -Force -Path (Join-Path $electronDir "dist") | Out-Null
      & tar -xf $zip.FullName -C (Join-Path $electronDir "dist")
    }
  }
  if (-not (Test-Path $electronExe)) { throw "Electron 运行时下载失败" }
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText((Join-Path $electronDir "path.txt"), "electron.exe", $utf8)
}

function Invoke-BumpVersion([string]$Platform) {
  Ensure-Command "node"
  $out = & node (Join-Path $PSScriptRoot "bump-app-version.mjs") $Platform
  if ($LASTEXITCODE -ne 0) { throw "版本号没有加上" }
  Write-Host "本次版本: $out" -ForegroundColor Cyan
}

function Clear-MetroCache {
  $dirs = @(
    (Join-Path $env:TEMP "metro-cache"),
    (Join-Path $env:LOCALAPPDATA "Temp\metro-cache"),
    (Join-Path $MobileDir ".metro"),
    (Join-Path $ProjectRoot "node_modules\.cache\metro")
  )
  foreach ($dir in $dirs) {
    if ($dir -and (Test-Path $dir)) {
      Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  foreach ($root in @($env:TEMP, (Join-Path $env:LOCALAPPDATA "Temp"))) {
    if (-not $root -or -not (Test-Path $root)) { continue }
    Get-ChildItem $root -Directory -ErrorAction SilentlyContinue |
      Where-Object { $_.Name -like "metro-*" -or $_.Name -like "haste-map-*" } |
      ForEach-Object { Remove-Item $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

function Assert-PackageApiUrl([string]$Kind, [string]$File, [string]$ServerUrl) {
  Ensure-Command "node"
  & node (Join-Path $PSScriptRoot "assert-package-api-url.mjs") --kind $Kind --file $File --api $ServerUrl
  if ($LASTEXITCODE -ne 0) { throw "安装包没有写入本次服务器地址 $ServerUrl" }
}

function Pack-Pc([string]$ServerUrl) {
  Write-Step "打包 PC 端安装包"
  Ensure-Command "pnpm"
  Invoke-BumpVersion "desktop"
  Push-Location $ProjectRoot
  $desktopPkg = Join-Path $DesktopDir "package.json"
  $desktopPkgBackup = Join-Path $DesktopDir "package.json.bak-pack"
  try {
    Invoke-Pnpm @("--filter", "@hotel/portal-web", "build")
    Ensure-ElectronRuntime
    Copy-DisplayNames
    Ensure-Command "node"
    & node (Join-Path $PSScriptRoot "ensure-desktop-icon.mjs")
    if ($LASTEXITCODE -ne 0) { throw "生成电脑默认图标失败" }
    $icoPath = Join-Path $DesktopDir "brand-icon.ico"
    $pngPath = Join-Path $DesktopDir "brand-icon.png"
    Remove-Item $icoPath, $pngPath -Force -ErrorAction SilentlyContinue
    Fetch-BrandIcon $ServerUrl $pngPath $icoPath
    $serverJson = "{`r`n  `"serverUrl`": `"$ServerUrl`"`r`n}`r`n"
    Write-Utf8NoBom (Join-Path $DesktopDir "server.json") $serverJson
    if (Test-Path $pngPath) {
      & node (Join-Path $PSScriptRoot "ensure-desktop-icon.mjs") --png $pngPath --ico $icoPath
      if ($LASTEXITCODE -ne 0) { throw "生成电脑上传图标失败" }
    }
    if (Test-Path $icoPath) {
      Copy-Item $desktopPkg $desktopPkgBackup -Force
      $pkgText = [System.IO.File]::ReadAllText($desktopPkg)
      $pkgText = $pkgText -replace '"icon":\s*"icon.ico"', '"icon": "brand-icon.ico"'
      $pkgText = $pkgText -replace '"installerIcon":\s*"icon.ico"', '"installerIcon": "brand-icon.ico"'
      $pkgText = $pkgText -replace '"uninstallerIcon":\s*"icon.ico"', '"uninstallerIcon": "brand-icon.ico"'
      if ($pkgText -notmatch '"brand-icon.ico"') {
        $pkgText = $pkgText -replace '("icon.ico",)', "`$1`r`n      `"brand-icon.ico`","
      }
      Write-Utf8NoBom $desktopPkg $pkgText
    }
    Push-Location $DesktopDir
    try {
      $env:CSC_IDENTITY_AUTO_DISCOVERY = "false"
      & pnpm run pack
      if ($LASTEXITCODE -ne 0) { throw "PC 端打包失败" }
    } finally {
      Pop-Location
    }
  } finally {
    if (Test-Path $desktopPkgBackup) {
      Move-Item $desktopPkgBackup $desktopPkg -Force
    }
    Pop-Location
  }

  $setup = Get-ChildItem (Join-Path $OutDir "pc") -Filter "HotelAISystem-PC-Setup.exe" -Recurse -ErrorAction SilentlyContinue |
    Select-Object -First 1
  if (-not $setup) { throw "没有找到 PC 安装包 HotelAISystem-PC-Setup.exe" }
  $packDir = Get-PackOutputDir
  $dest = Join-Path $packDir "HotelAISystem-PC-Setup.exe"
  Copy-Item $setup.FullName $dest -Force
  Assert-PackageApiUrl "pc" $dest $ServerUrl
  Write-Host "PC 安装包: $dest" -ForegroundColor Green
}

function Ensure-AndroidToolchain {
  $jdk = Find-Jdk17
  if (-not $jdk) { throw "打包 Android 需要 JDK 17。请先安装 Microsoft OpenJDK 17。" }
  $sdk = Find-AndroidSdk
  if (-not $sdk) { throw "找不到 Android SDK。请确认 ANDROID_HOME 指向 C:\Android 或本机 SDK 目录。" }

  $env:JAVA_HOME = $jdk
  $env:ANDROID_HOME = $sdk
  $env:ANDROID_SDK_ROOT = $sdk
  # Windows 默认 MAX_PATH=260。Cursor 沙箱会把 GRADLE_USER_HOME 指到很长的临时目录，
  # React Native prefab 路径会超长导致 ninja Stat 失败。打包固定用短目录。
  $shortGradle = "E:\gh"
  New-Item -ItemType Directory -Force -Path $shortGradle | Out-Null
  $env:GRADLE_USER_HOME = $shortGradle
  $ndkHome = Join-Path $sdk "ndk\27.1.12297006"
  $env:ANDROID_NDK_HOME = $ndkHome
  $env:NDK_ROOT = $ndkHome
  $env:NDKROOT = $ndkHome
  $env:NODE_ENV = "production"
  $env:Path = "$(Join-Path $jdk 'bin');$(Join-Path $sdk 'platform-tools');$(Join-Path $sdk 'cmake\3.22.1\bin');$env:Path"

  $sdkmanager = Join-Path $sdk "cmdline-tools\latest\bin\sdkmanager.bat"
  if (-not (Test-Path $sdkmanager)) { throw "找不到 sdkmanager：$sdkmanager" }

  $needed = @(
    @{ Path = "platforms\android-36"; Package = "platforms;android-36" },
    @{ Path = "build-tools\36.0.0"; Package = "build-tools;36.0.0" },
    @{ Path = "ndk\27.1.12297006"; Package = "ndk;27.1.12297006" },
    @{ Path = "cmake\3.22.1"; Package = "cmake;3.22.1" }
  )
  $missing = @($needed | Where-Object { -not (Test-Path (Join-Path $sdk $_.Path)) } | ForEach-Object { $_.Package })
  if ($missing.Count -gt 0) {
    Write-Step "安装 Android 构建组件: $($missing -join ', ')"
    $yes = 1..40 | ForEach-Object { "y" }
    $yes | & $sdkmanager --sdk_root=$sdk --licenses | Out-Null
    & $sdkmanager --sdk_root=$sdk @missing
    if ($LASTEXITCODE -ne 0) { throw "Android SDK 组件安装失败" }
  }
  return @{ Jdk = $jdk; Sdk = $sdk }
}

function Ensure-GradleDist([string]$AndroidDir) {
  $wrapper = Join-Path $AndroidDir "gradle\wrapper\gradle-wrapper.properties"
  if (-not (Test-Path $wrapper)) { throw "找不到 gradle-wrapper.properties" }
  $text = Get-Content $wrapper -Raw
  if ($text -notmatch "gradle-([0-9.]+)-bin\.zip") { throw "无法识别 Gradle 版本" }
  $version = $Matches[1]
  $cacheDir = Join-Path $ProjectRoot "tmp\gradle"
  New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
  $zip = Join-Path $cacheDir "gradle-$version-bin.zip"
  if (-not (Test-Path $zip) -or ((Get-Item $zip).Length -lt 1000000)) {
    Write-Host "正在下载 Gradle $version …"
    $url = "https://services.gradle.org/distributions/gradle-$version-bin.zip"
    & curl.exe -L --fail --retry 3 -o $zip $url
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $zip)) { throw "下载 Gradle 失败" }
  }
  $fileUrl = ([Uri]$zip).AbsoluteUri.Replace("file:///", "file\:///")
  $updated = $text -replace "(?m)^distributionUrl=.*", "distributionUrl=$fileUrl"
  if ($updated -notmatch "(?m)^validateDistributionUrl=") {
    $updated = $updated.TrimEnd() + "`r`nvalidateDistributionUrl=true`r`n"
  } else {
    $updated = $updated -replace "(?m)^validateDistributionUrl=.*", "validateDistributionUrl=true"
  }
  Set-Content -Path $wrapper -Value $updated -Encoding ASCII
}

function Ensure-AndroidMavenMirrors([string]$AndroidDir) {
  $gradleFile = Join-Path $AndroidDir "build.gradle"
  if (-not (Test-Path $gradleFile)) { throw "找不到 android/build.gradle" }
  $text = [System.IO.File]::ReadAllText($gradleFile)
  if ($text -notmatch "maven\.aliyun\.com/repository/central") {
    $mirror = @"
    maven { url "https://maven.aliyun.com/repository/google" }
    maven { url "https://maven.aliyun.com/repository/central" }

"@
    $text = [regex]::Replace($text, "(repositories\s*\{\s*)", "`$1`r`n$mirror")
    Write-Utf8NoBom $gradleFile $text
  }
}

function Install-GradleCachedFile([string]$GradleHome, [string]$Group, [string]$Artifact, [string]$Version, [string]$Sha1, [string]$Source) {
  $dir = Join-Path $GradleHome "caches\modules-2\files-2.1\$Group\$Artifact\$Version\$Sha1"
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
  Copy-Item $Source (Join-Path $dir (Split-Path $Source -Leaf)) -Force
}

function Ensure-ReactNativeAars {
  $cacheDir = Join-Path $ProjectRoot "tmp\maven"
  New-Item -ItemType Directory -Force -Path $cacheDir | Out-Null
  $items = @(
    @{ File = "react-android-0.81.5-release.aar"; Artifact = "react-android"; Sha1 = "8de270a2394cba16d10053186f09af98c9cb8308"; Min = 100000000 },
    @{ File = "hermes-android-0.81.5-release.aar"; Artifact = "hermes-android"; Sha1 = "1ce2d3960429d0548da72dbe260bd758b78e9212"; Min = 40000000 }
  )
  $homes = @()
  if ($env:GRADLE_USER_HOME) { $homes += $env:GRADLE_USER_HOME }
  $homes += (Join-Path $env:USERPROFILE ".gradle")
  $homes = $homes | Select-Object -Unique

  foreach ($item in $items) {
    $local = Join-Path $cacheDir $item.File
    if (-not (Test-Path $local) -or ((Get-Item $local).Length -lt $item.Min)) {
      Write-Host "正在下载 $($item.File) …"
      $url = "https://maven.aliyun.com/repository/central/com/facebook/react/$($item.Artifact)/0.81.5/$($item.File)"
      & curl.exe -L --fail --retry 3 -o $local $url
      if ($LASTEXITCODE -ne 0 -or -not (Test-Path $local)) { throw "下载 $($item.File) 失败" }
    }
    $sha1 = (Get-FileHash -Algorithm SHA1 $local).Hash.ToLower()
    if ($sha1 -ne $item.Sha1) { throw "$($item.File) 校验失败" }
    foreach ($homeDir in $homes) {
      Install-GradleCachedFile $homeDir "com.facebook.react" $item.Artifact "0.81.5" $item.Sha1 $local
    }
  }
}

function Write-Utf8NoBom([string]$Path, [string]$Text) {
  $utf8 = New-Object System.Text.UTF8Encoding $false
  [System.IO.File]::WriteAllText($Path, $Text, $utf8)
}

function Ensure-AndroidCleartext {
  $manifest = Join-Path $MobileDir "android\app\src\main\AndroidManifest.xml"
  if (-not (Test-Path $manifest)) { throw "找不到 AndroidManifest.xml" }
  $text = [System.IO.File]::ReadAllText($manifest)
  if ($text -notmatch "android:usesCleartextTraffic=") {
    $text = $text -replace "<application ", '<application android:usesCleartextTraffic="true" '
    Write-Utf8NoBom $manifest $text
  }
}

$script:NativeRelocs = @()

function Remove-Junction([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  $item = Get-Item $Path -Force
  if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) {
    cmd /c "rmdir `"$Path`"" | Out-Null
  }
}

# 上次打包留下的产物路径会超过 260 字符，Remove-Item 删不掉，第二次打包就会失败
function Remove-LongTree([string]$Path) {
  if (-not (Test-Path $Path)) { return }
  cmd /c "rmdir /s /q `"\\?\$Path`"" | Out-Null
  if (Test-Path $Path) { throw "清理旧文件失败: $Path" }
}

function Restore-ShortNativeModules {
  foreach ($reloc in @($script:NativeRelocs)) {
    Remove-Junction $reloc.Link
    if (Test-Path $reloc.Backup) {
      if (Test-Path $reloc.Link) { Remove-Item $reloc.Link -Recurse -Force -ErrorAction SilentlyContinue }
      Rename-Item $reloc.Backup (Split-Path $reloc.Link -Leaf)
    }
  }
  $script:NativeRelocs = @()
}

function Repair-LeftoverNativeRelocs {
  $pnpmRoot = Join-Path $ProjectRoot "node_modules\.pnpm"
  if (-not (Test-Path $pnpmRoot)) { return }
  Get-ChildItem $pnpmRoot -Directory | ForEach-Object {
    $mods = Join-Path $_.FullName "node_modules"
    if (-not (Test-Path $mods)) { return }
    Get-ChildItem $mods -Directory -Filter "*.bak-pack" -ErrorAction SilentlyContinue | ForEach-Object {
      $backup = $_.FullName
      $link = $backup.Substring(0, $backup.Length - ".bak-pack".Length)
      Remove-Junction $link
      if ((Test-Path $link) -and -not ((Get-Item $link -Force).Attributes -band [System.IO.FileAttributes]::ReparsePoint)) {
        Remove-Item $link -Recurse -Force -ErrorAction SilentlyContinue
      }
      if (-not (Test-Path $link) -and (Test-Path $backup)) {
        Rename-Item $backup (Split-Path $link -Leaf)
      }
    }
  }
}

function Enable-ShortNativeModules {
  Repair-LeftoverNativeRelocs
  Restore-ShortNativeModules
  $shortBase = "E:\n"
  New-Item -ItemType Directory -Force -Path $shortBase | Out-Null
  $script:NativeRelocIndex = 0
  $script:ShortNativeMaps = @()
  $pnpmRoot = Join-Path $ProjectRoot "node_modules\.pnpm"
  if (-not (Test-Path $pnpmRoot)) { return }

  Get-ChildItem $pnpmRoot -Directory | ForEach-Object {
    $mods = Join-Path $_.FullName "node_modules"
    if (-not (Test-Path $mods)) { return }
    Get-ChildItem $mods -Directory -ErrorAction SilentlyContinue | ForEach-Object {
      $pkgDir = $_.FullName
      $cmake = Join-Path $pkgDir "android\CMakeLists.txt"
      if (-not (Test-Path $cmake)) { return }
      $item = Get-Item $pkgDir -Force
      if ($item.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { return }

      $script:NativeRelocIndex += 1
      $dest = Join-Path $shortBase ("m$($script:NativeRelocIndex)")
      Remove-LongTree $dest
      New-Item -ItemType Directory -Force -Path $dest | Out-Null
      & robocopy $pkgDir $dest /E /XD .cxx build /NFL /NDL /NJH /NJS /nc /ns /np | Out-Null
      if ($LASTEXITCODE -ge 8) { throw "复制原生模块到短路径失败: $pkgDir" }

      $name = Split-Path $pkgDir -Leaf
      $androidDir = (Join-Path $dest "android").Replace("\", "/")
      $script:ShortNativeMaps += @{ Name = $name; AndroidDir = $androidDir }
      Write-Host "原生模块短路径: $name -> $androidDir"
    }
  }

  $androidRoot = Join-Path $MobileDir "android"
  $mapLines = @("def shortNativeProjects = [")
  foreach ($map in @($script:ShortNativeMaps)) {
    $mapLines += "  '$($map.Name)': '$($map.AndroidDir)',"
  }
  $mapLines += "]"
  $mapLines += "shortNativeProjects.each { name, dir ->"
  $mapLines += "  def p = findProject(':' + name)"
  $mapLines += "  if (p != null) { p.projectDir = file(dir) }"
  $mapLines += "}"
  Write-Utf8NoBom (Join-Path $androidRoot "short-native.gradle") (($mapLines -join "`r`n") + "`r`n")

  $settings = Join-Path $androidRoot "settings.gradle"
  $settingsText = [System.IO.File]::ReadAllText($settings)
  if ($settingsText -notmatch "short-native\.gradle") {
    $settingsText = $settingsText.TrimEnd() + "`r`n`r`ndef shortNative = file(`"short-native.gradle`")`r`nif (shortNative.exists()) apply from: shortNative`r`n"
    Write-Utf8NoBom $settings $settingsText
  }
}

function Clear-NativeCxxCache {
  $dirs = @(
    (Join-Path $MobileDir "android\app\.cxx"),
    (Join-Path $MobileDir "android\app\build")
  )
  $pnpmRoot = Join-Path $ProjectRoot "node_modules\.pnpm"
  if (Test-Path $pnpmRoot) {
    $dirs += @(
      Get-ChildItem $pnpmRoot -Directory -ErrorAction SilentlyContinue | ForEach-Object {
        $mods = Join-Path $_.FullName "node_modules"
        if (Test-Path $mods) {
          Get-ChildItem $mods -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            Join-Path $_.FullName "android\.cxx"
          }
        }
      }
    )
  }
  if (Test-Path "E:\n") {
    $dirs += @(Get-ChildItem "E:\n" -Directory -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName "android\.cxx" })
  }
  foreach ($dir in $dirs) {
    if ($dir -and (Test-Path $dir)) { Remove-Item $dir -Recurse -Force -ErrorAction SilentlyContinue }
  }
}

function Restore-MobilePackageScripts {
  $pkgPath = Join-Path $MobileDir "package.json"
  $text = [System.IO.File]::ReadAllText($pkgPath)
  if ($text.Length -gt 0 -and [int][char]$text[0] -eq 0xFEFF) { $text = $text.Substring(1) }
  $text = $text -replace '"android":\s*"[^"]+"', '"android": "expo start --android"'
  $text = $text -replace '"ios":\s*"[^"]+"', '"ios": "expo start --ios"'
  $text = $text -replace '"web":\s*"[^"]+"', '"web": "expo start --web"'
  if (-not $text.EndsWith("`n")) { $text += "`n" }
  Write-Utf8NoBom $pkgPath $text
}

function Pack-Mobile([string]$ServerUrl) {
  Write-Step "打包移动端 Android 安装包"
  Ensure-Command "pnpm"
  Invoke-BumpVersion "mobile"
  $tools = Ensure-AndroidToolchain

  Repair-LeftoverNativeRelocs
  Push-Location $MobileDir
  try {
    $env:EXPO_PUBLIC_API_BASE_URL = $ServerUrl
    $env:EXPO_NO_GIT_STATUS = "1"
    $env:CI = "1"
    # 本机 Expo Web 常占 8081。打包 Metro 另开端口，避免打到一半挂死。
    $env:RCT_METRO_PORT = "8088"
    # 先清 Metro 缓存，避免上次局域网地址被写进这次的发布版 APK。
    Clear-MetroCache
    Write-Host "移动端将连接: $ServerUrl"
    $brandPng = Join-Path $MobileDir "assets\brand-icon.png"
    Remove-Item $brandPng -Force -ErrorAction SilentlyContinue
    Fetch-BrandIcon $ServerUrl $brandPng ""
    $appJsonPath = Join-Path $MobileDir "app.json"
    $appJsonBackup = Join-Path $MobileDir "app.json.bak-pack"
    if (Test-Path $brandPng) {
      Copy-Item $appJsonPath $appJsonBackup -Force
      & node (Join-Path $PSScriptRoot "apply-mobile-brand-icon.mjs")
      if ($LASTEXITCODE -ne 0) { throw "写入本次打包图标失败" }
    }
    try {
      & pnpm exec expo prebuild --platform android
      if ($LASTEXITCODE -ne 0) { throw "生成 Android 工程失败" }
      Apply-AndroidAppNames
    } finally {
      if (Test-Path $appJsonBackup) { Move-Item $appJsonBackup $appJsonPath -Force }
    }

    $localProps = Join-Path $MobileDir "android\local.properties"
    $sdkDir = $tools.Sdk.Replace("\", "\\")
    $ndkDir = (Join-Path $tools.Sdk "ndk\27.1.12297006").Replace("\", "\\")
    Set-Content -Path $localProps -Value @("sdk.dir=$sdkDir", "ndk.dir=$ndkDir") -Encoding ASCII

    $gradleProps = Join-Path $MobileDir "android\gradle.properties"
    $javaHome = $tools.Jdk.Replace("\", "/")
    $lines = @()
    if (Test-Path $gradleProps) { $lines = Get-Content $gradleProps }
    $lines = @($lines | Where-Object { $_ -notmatch "^org\.gradle\.java\.home=" -and $_ -notmatch "^expo\.webp\.animated=" -and $_ -notmatch "^reactNativeArchitectures=" })
    $lines += "org.gradle.java.home=$javaHome"
    $lines += "expo.webp.animated=true"
    $lines += "reactNativeArchitectures=armeabi-v7a,arm64-v8a"
    Set-Content -Path $gradleProps -Value $lines -Encoding ASCII
    Ensure-GradleDist (Join-Path $MobileDir "android")
    Ensure-AndroidMavenMirrors (Join-Path $MobileDir "android")
    Ensure-ReactNativeAars
    Ensure-AndroidCleartext
    Restore-MobilePackageScripts
    Clear-NativeCxxCache
    Enable-ShortNativeModules

    Push-Location (Join-Path $MobileDir "android")
    try {
      $env:JAVA_HOME = $tools.Jdk
      $env:ANDROID_HOME = $tools.Sdk
      $prevEap = $ErrorActionPreference
      $ErrorActionPreference = "Continue"
      $javaVer = & "$($tools.Jdk)\bin\java.exe" -version 2>&1 | Select-Object -First 1
      $ErrorActionPreference = $prevEap
      Write-Host "使用 JDK: $javaVer"
      & .\gradlew.bat assembleRelease --no-daemon --no-parallel --max-workers=2
      if ($LASTEXITCODE -ne 0) { throw "Android 打包失败" }
    } finally {
      Pop-Location
    }
  } finally {
    Pop-Location
    Repair-LeftoverNativeRelocs
  }

  $apk = Join-Path $MobileDir "android\app\build\outputs\apk\release\app-release.apk"
  if (-not (Test-Path $apk)) {
    $apk = Get-ChildItem (Join-Path $MobileDir "android\app\build\outputs\apk") -Filter "*.apk" -Recurse -ErrorAction SilentlyContinue |
      Select-Object -First 1 -ExpandProperty FullName
  }
  if (-not $apk -or -not (Test-Path $apk)) { throw "没有找到 Android 安装包" }
  $packDir = Get-PackOutputDir
  $dest = Join-Path $packDir "HotelAISystem-mobile.apk"
  Copy-Item $apk $dest -Force
  Assert-PackageApiUrl "apk" $dest $ServerUrl
  Write-Host "移动端安装包: $dest" -ForegroundColor Green
}

if (-not $ApiBaseUrl) { $ApiBaseUrl = Get-LanApiUrl }

if ($Target -eq "ask" -and -not $NonInteractive) {
  Write-Host "酒店服务平台一键打包"
  Write-Host "1) PC 端 Windows 安装包"
  Write-Host "2) 移动端 Android 安装包"
  Write-Host "3) 两端都打包"
  $choice = Read-Host "请选择 1 / 2 / 3"
  switch ($choice) {
    "1" { $Target = "pc" }
    "2" { $Target = "mobile" }
    "3" { $Target = "both" }
    default { throw "没有选择有效的打包目标" }
  }
  $typed = Read-Host "服务器地址 [$ApiBaseUrl]"
  if ($typed) { $ApiBaseUrl = $typed }
}

$ApiBaseUrl = Normalize-ApiUrl $ApiBaseUrl
if ($Release -or $ApiBaseUrl -eq "https://karashotel.com") {
  $PackRoot = Join-Path $DistDir "正式版"
}
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
New-Item -ItemType Directory -Force -Path $PackRoot | Out-Null

Write-Host "打包目标: $Target"
Write-Host "服务器地址: $ApiBaseUrl"
if ($PackRoot -ne $DistDir) {
  Write-Host "正式版产物目录: $PackRoot"
} else {
  Write-Host "实机安装后，手机和另一台电脑都要能访问这个地址；本机服务也需先启动。"
}

switch ($Target) {
  "pc" { Pack-Pc $ApiBaseUrl }
  "mobile" { Pack-Mobile $ApiBaseUrl }
  "both" {
    Pack-Pc $ApiBaseUrl
    Pack-Mobile $ApiBaseUrl
  }
  default { throw "请指定 -Target pc / mobile / both" }
}

Write-Step "打包完成"
if ($PackDir -and (Test-Path $PackDir)) {
  Write-Host "本次产物目录: $PackDir" -ForegroundColor Green
  Get-ChildItem $PackDir -File | ForEach-Object { Write-Host $_.FullName }
}
if (-not $NonInteractive) {
  Write-Host ""
  Read-Host "按回车键关闭"
}

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
if (-not (Test-Path $csc)) { $csc = "C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe" }
if (-not (Test-Path $csc)) { throw "找不到 csc.exe，无法生成一键打包.exe" }

$src = Join-Path $PSScriptRoot "PackAppsGui.cs"
$out = Join-Path $root "一键打包.exe"
$releaseOut = Join-Path $root "一键打包发布版.exe"

& $csc /nologo /target:winexe /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:$out $src
if ($LASTEXITCODE -ne 0) { throw "编译一键打包.exe 失败" }
Write-Host "已生成 $out"

& $csc /nologo /define:RELEASE_PACK /target:winexe /r:System.Windows.Forms.dll /r:System.Drawing.dll /out:$releaseOut $src
if ($LASTEXITCODE -ne 0) { throw "编译一键打包发布版.exe 失败" }
Write-Host "已生成 $releaseOut"

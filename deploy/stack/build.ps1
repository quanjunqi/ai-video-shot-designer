# 统一栈构建脚本：把镜序 + 模型中心的 Go 服务交叉编译成 Linux 二进制，并构建前端。
# 不在容器里装 Go 工具链（本机 Go 1.27，公共镜像还没跟上），构建快且可复现。
#
#   pwsh -File deploy/stack/build.ps1            # 全量
#   pwsh -File deploy/stack/build.ps1 -SkipWeb   # 只编 Go
param(
    [string]$GatewayRepo = 'D:\ai-worker',
    [switch]$SkipWeb
)
$ErrorActionPreference = 'Stop'
$stack = $PSScriptRoot
$repo = (Resolve-Path (Join-Path $stack '..\..')).Path
$bin = Join-Path $stack 'bin'
New-Item -ItemType Directory -Force $bin | Out-Null

$env:GOOS = 'linux'
$env:GOARCH = 'amd64'
$env:CGO_ENABLED = '0'
$env:GOPATH = if ($env:GOPATH) { $env:GOPATH } else { Join-Path $env:USERPROFILE 'go' }

function Build-Go([string]$workdir, [string]$pkg, [string]$out) {
    Push-Location $workdir
    try {
        Write-Host "build $out" -ForegroundColor Cyan
        & go build -trimpath -ldflags '-s -w' -o (Join-Path $bin $out) $pkg
        if ($LASTEXITCODE -ne 0) { throw "go build failed: $workdir $pkg" }
    } finally { Pop-Location }
}

foreach ($svc in 'workspace', 'production', 'asset', 'execution', 'web-bff', 'outbox-relay') {
    Build-Go (Join-Path $repo "services\$svc") './cmd/server' $svc
}

foreach ($cmd in 'gateway-admin', 'gateway-runtime', 'gateway-worker', 'migrate', 'storage-init') {
    $name = if ($cmd -eq 'migrate') { 'gateway-migrate' } elseif ($cmd -eq 'storage-init') { 'gateway-storage-init' } else { $cmd }
    Build-Go $GatewayRepo "./cmd/$cmd" $name
}

if (-not $SkipWeb) {
    Push-Location (Join-Path $repo 'apps\web')
    try {
        Write-Host 'build web (npm run build)' -ForegroundColor Cyan
        if (-not (Test-Path 'node_modules')) { & npm ci; if ($LASTEXITCODE -ne 0) { throw 'npm ci failed' } }
        & npm run build
        if ($LASTEXITCODE -ne 0) { throw 'web build failed' }
        $dist = Join-Path $stack 'bin\web'
        if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
        New-Item -ItemType Directory -Force $dist | Out-Null
        Copy-Item 'dist\output\*' $dist -Recurse -Force
        if (Test-Path 'dist\output_resource') { Copy-Item 'dist\output_resource\*' $dist -Recurse -Force }
    } finally { Pop-Location }
}

Get-ChildItem $bin -File | Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } } | Format-Table | Out-String
Write-Host "done -> $bin" -ForegroundColor Green

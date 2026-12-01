#requires -Version 7.0
<#
.SYNOPSIS
  本地拉起镜序（镜序 Studio）后端六个服务，并做健康检查。

.DESCRIPTION
  只负责「进程」；库/Redis/对象存储请先用 compose 启动（见 docs/getting-started/local-setup.md）。
  环境变量来自 deploy/local/.env，端口与令牌都在其中，不读仓库外文件。

.EXAMPLE
  pwsh -NoProfile -File deploy/local/start-local.ps1 -Action start

.EXAMPLE
  pwsh -NoProfile -File deploy/local/start-local.ps1 -Action start -Build
#>
param(
  [ValidateSet('start', 'stop', 'status')]
  [string]$Action = 'status',
  [switch]$Build
)

$ErrorActionPreference = 'Stop'

$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$envFile = Join-Path $PSScriptRoot '.env'
$binDir = Join-Path $env:TEMP 'sd-bin'
$logDir = Join-Path $env:TEMP 'sd-logs'
$pidFile = Join-Path $logDir 'pids.json'

$services = @('workspace', 'production', 'asset', 'execution', 'web-bff', 'outbox-relay')
$ports = @{ 'workspace' = 18082; 'production' = 18081; 'asset' = 8084; 'execution' = 8085; 'web-bff' = 8090 }

function Read-Env([string]$path) {
  $map = @{}
  Get-Content -LiteralPath $path | Where-Object { $_ -match '^[A-Z_][A-Z0-9_]*=' } | ForEach-Object {
    $k, $v = $_ -split '=', 2
    $map[$k] = $v
  }
  return $map
}

function Get-ServiceEnv([hashtable]$cfg, [string]$name) {
  $u = $cfg['POSTGRES_USER']
  $p = $cfg['POSTGRES_PASSWORD']
  $dsn = { param($db) "postgres://$u`:$p@127.0.0.1:5432/$db`?sslmode=disable" }
  switch ($name) {
    'workspace' {
      return @{
        WORKSPACE_DATABASE_URL   = (& $dsn 'workspace')
        WORKSPACE_INTERNAL_TOKEN = $cfg['WORKSPACE_INTERNAL_TOKEN']
        WORKSPACE_CRED_KEY       = $cfg['WORKSPACE_CRED_KEY']
        WORKSPACE_LISTEN_ADDR    = '127.0.0.1:18082'
      }
    }
    'production' {
      return @{
        PRODUCTION_DATABASE_URL   = (& $dsn 'production')
        PRODUCTION_INTERNAL_TOKEN = $cfg['PRODUCTION_INTERNAL_TOKEN']
        PRODUCTION_LISTEN_ADDR    = '127.0.0.1:18081'
      }
    }
    'asset' {
      return @{
        ASSET_DATABASE_URL   = (& $dsn 'asset')
        ASSET_INTERNAL_TOKEN = $cfg['ASSET_INTERNAL_TOKEN']
        ASSET_S3_ENDPOINT    = '127.0.0.1:9333'
        ASSET_S3_BUCKET      = 'assets'
        ASSET_S3_ACCESS_KEY  = 'sdlocal'
        ASSET_S3_SECRET_KEY  = 'sdlocal-secret-2026'
        ASSET_LISTEN_ADDR    = '127.0.0.1:8084'
      }
    }
    'execution' {
      # EXECUTION_UPSTREAM=modelcenter：生成能力全部走模型中心（D:\ai-worker 运行时）。
      return @{
        EXECUTION_DATABASE_URL             = (& $dsn 'execution')
        EXECUTION_INTERNAL_TOKEN           = $cfg['EXECUTION_INTERNAL_TOKEN']
        EXECUTION_LISTEN_ADDR              = '127.0.0.1:8085'
        EXECUTION_WORKSPACE_URL            = 'http://127.0.0.1:18082'
        WORKSPACE_INTERNAL_TOKEN           = $cfg['WORKSPACE_INTERNAL_TOKEN']
        ASSET_BASE_URL                     = 'http://127.0.0.1:8084'
        ASSET_INTERNAL_TOKEN               = $cfg['ASSET_INTERNAL_TOKEN']
        APP_PUBLIC_BASE_URL                = 'http://localhost:4300'
        EXECUTION_UPSTREAM                 = 'modelcenter'
        MODEL_GATEWAY_BASE_URL             = 'http://127.0.0.1:8082'
        MODEL_GATEWAY_IMAGE_MODEL_CODE     = 'gpt-image-2'
        MODEL_GATEWAY_TEXT_MODEL_CODE      = 'kimi-k3'
        # 视频模型码与参考图公网存储：视频上游要自己拉参考图，本机立绘取不到。
        # 值写在 deploy/local/.env（该文件已被 .gitignore 排除，不入库）。
        MODEL_GATEWAY_VIDEO_MODEL_CODE     = $cfg['VIDEO_MODEL_CODE']
        OSS_ENDPOINT                       = $cfg['OSS_ENDPOINT']
        OSS_BUCKET                         = $cfg['OSS_BUCKET']
        OSS_ACCESS_KEY_ID                  = $cfg['OSS_ACCESS_KEY_ID']
        OSS_ACCESS_KEY_SECRET              = $cfg['OSS_ACCESS_KEY_SECRET']
        OSS_PUBLIC_BASE                    = $cfg['OSS_PUBLIC_BASE']
      }
    }
    'web-bff' {
      return @{
        BFF_LISTEN_ADDR           = '127.0.0.1:8090'
        BFF_WORKSPACE_URL         = 'http://127.0.0.1:18082'
        BFF_PRODUCTION_URL        = 'http://127.0.0.1:18081'
        BFF_ASSET_URL             = 'http://127.0.0.1:8084'
        BFF_EXECUTION_URL         = 'http://127.0.0.1:8085'
        WORKSPACE_INTERNAL_TOKEN  = $cfg['WORKSPACE_INTERNAL_TOKEN']
        PRODUCTION_INTERNAL_TOKEN = $cfg['PRODUCTION_INTERNAL_TOKEN']
        ASSET_INTERNAL_TOKEN      = $cfg['ASSET_INTERNAL_TOKEN']
        EXECUTION_INTERNAL_TOKEN  = $cfg['EXECUTION_INTERNAL_TOKEN']
        BFF_DEV_WORKSPACE_ID      = 'ws_dev'
        BFF_DEV_ACTOR_ID          = 'user_dev'
      }
    }
    'outbox-relay' {
      return @{
        OUTBOX_DATABASE_URL    = (& $dsn 'production')
        OUTBOX_EXECUTION_URL   = 'http://127.0.0.1:8085'
        OUTBOX_EXECUTION_TOKEN = $cfg['EXECUTION_INTERNAL_TOKEN']
      }
    }
  }
}

function Read-Pids {
  if (Test-Path -LiteralPath $pidFile) {
    return @(Get-Content -LiteralPath $pidFile -Raw | ConvertFrom-Json)
  }
  return @()
}

switch ($Action) {
  'start' {
    if (-not (Test-Path -LiteralPath $envFile)) { throw "缺少 $envFile" }
    New-Item -ItemType Directory -Force -Path $logDir | Out-Null
    $cfg = Read-Env $envFile
    if ($Build) {
      $env:GOPROXY = 'https://goproxy.cn,direct'
      foreach ($svc in $services) {
        Push-Location (Join-Path $repo "services\$svc")
        try {
          go build -o (Join-Path $binDir "$svc.exe") ./cmd/server
          if ($LASTEXITCODE -ne 0) { throw "编译失败：$svc" }
        } finally { Pop-Location }
      }
    }
    foreach ($svc in $services) {
      $exe = Join-Path $binDir "$svc.exe"
      if (-not (Test-Path -LiteralPath $exe)) { throw "缺少 $exe（先加 -Build）" }
    }
    $started = @()
    foreach ($svc in $services) {
      $alive = Get-Process -Name $svc -ErrorAction SilentlyContinue
      if ($alive) {
        Write-Output "skip  $svc 已在运行（pid $($alive.Id -join ',')）"
        $started += @{ name = $svc; pid = $alive.Id }
        continue
      }
      $proc = Start-Process -FilePath (Join-Path $binDir "$svc.exe") `
        -Environment (Get-ServiceEnv $cfg $svc) -WindowStyle Hidden -PassThru `
        -RedirectStandardOutput (Join-Path $logDir "$svc.log") `
        -RedirectStandardError (Join-Path $logDir "$svc.err.log")
      Write-Output "start $svc（pid $($proc.Id)）"
      $started += @{ name = $svc; pid = $proc.Id }
    }
    $started | ConvertTo-Json | Set-Content -LiteralPath $pidFile -Encoding utf8
    Start-Sleep -Seconds 4
    foreach ($svc in @('workspace', 'production', 'asset', 'execution', 'web-bff')) {
      $code = try { (Invoke-WebRequest "http://127.0.0.1:$($ports[$svc])/ready" -TimeoutSec 3 -UseBasicParsing).StatusCode } catch { '错误' }
      Write-Output ("ready {0,-10} :{1} => {2}" -f $svc, $ports[$svc], $code)
    }
  }
  'stop' {
    foreach ($svc in $services) {
      $exe = Join-Path $binDir "$svc.exe"
      # 只停本目录编译出来的同名进程，避免误杀别人的服务
      foreach ($p in @(Get-Process -Name $svc -ErrorAction SilentlyContinue)) {
        if ($p.Path -eq $exe) { Stop-Process -Id $p.Id -Force; Write-Output "stop  $svc（pid $($p.Id)）" }
      }
    }
    Remove-Item -LiteralPath $pidFile -ErrorAction SilentlyContinue
  }
  'status' {
    foreach ($svc in $services) {
      $p = Get-Process -Name $svc -ErrorAction SilentlyContinue
      if (-not $p) { Write-Output ("{0,-14} 未运行" -f $svc); continue }
      $ready = if ($ports.ContainsKey($svc)) {
        try { (Invoke-WebRequest "http://127.0.0.1:$($ports[$svc])/ready" -TimeoutSec 3 -UseBasicParsing).StatusCode } catch { '-' }
      } else { '-' }
      Write-Output ("{0,-14} pid {1,-6} ready {2}" -f $svc, $p.Id, $ready)
    }
  }
}

# 镜序 → 模型中心 链路自检（本地开发）。
#
# 为什么需要它：这条链路跨 4 个进程（web/execution/gateway/asset）+ 1 个外部对象存储，
# 出错时用户只看到一句 toast，而真正的原因可能是网络策略、请求语义、交付、配置缺一项。
# 之前都是「报一个错修一个」，每轮都要用户点一次付费生成才能暴露下一跳。
# 这个脚本把**所有不花钱就能验的前置条件**一次验完，红了先修，别让用户去点。
#
# 不做什么：不提交任何生成任务、不产生费用。要验真实出图请人手动点。
#
# 用法：pwsh -File scripts/preflight-modelcenter-link.ps1
# 可选：-GatewayKeyFile <path>  -WorkspaceId ws_dev -ActorId user_dev
param(
  [string]$GatewayKeyFile = 'D:\ai-worker\.local\dev\image-app-key.txt',
  [string]$WorkspaceId = 'ws_dev',
  [string]$ActorId = 'user_dev',
  [string]$GatewayBase = 'http://127.0.0.1:8082',
  [string]$BffBase = 'http://127.0.0.1:8090',
  [string]$ExecutionLog = "$env:TEMP\sd-logs\execution.log",
  [string]$OssPublicBase = 'https://cdn.qjqhs.fun',
  [string]$ImageModelCode = 'gpt-image-2'
)
$ErrorActionPreference = 'Stop'
$rows = @()
function Add-Row([string]$step, [string]$status, [string]$detail) {
  $script:rows += [pscustomobject]@{ 检查 = $step; 结果 = $status; 说明 = $detail }
}
function Try-Step([string]$name, [scriptblock]$body) {
  try { $body.Invoke() } catch { Add-Row $name 'ERR' $_.Exception.Message }
}

# 1) 网关可达 + Key 有效
$key = $null
Try-Step '网关访问 Key' {
  if (-not (Test-Path -LiteralPath $GatewayKeyFile)) { throw "找不到 Key 文件：$GatewayKeyFile" }
  $script:key = (Get-Content -LiteralPath $GatewayKeyFile -Raw).Trim()
  if (-not $script:key) { throw 'Key 文件为空' }
  Add-Row '网关访问 Key' 'OK' "已读取（$($script:key.Length) 字符，不回显）"
}
$auth = @{ Authorization = "Bearer $key" }

# 2) 图片模型是否在范围内、能力是否够用（参考图上限、编辑开关）
Try-Step '图片模型能力' {
  $r = Invoke-WebRequest -Uri "$GatewayBase/internal/ai/v1/models?capability=image.generate" -Headers $auth -TimeoutSec 15
  $body = $r.Content | ConvertFrom-Json
  # 契约：{ items: [...] }；参考图上限在 input_schema.properties.reference_file_ids.maxItems
  $list = if ($body.items) { $body.items } else { $body }
  if (-not $list) { throw 'Key 范围内没有 image.generate 模型' }
  $m = $list | Where-Object { $_.model_code -eq $ImageModelCode }
  if (-not $m) { throw "Key 范围内没有 $ImageModelCode（现有：$($list.model_code -join ', ')）" }
  $refProp = $m.input_schema.properties.reference_file_ids
  $refMax = 0
  if ($refProp -and $refProp.maxItems) { $refMax = [int]$refProp.maxItems }
  if ($refMax -lt 1) { throw "$ImageModelCode 不接受参考图（reference_file_ids.maxItems=$refMax），静帧会被拒" }
  if (-not $m.features.reference) { throw "$ImageModelCode 未开放参考图能力" }
  Add-Row '图片模型能力' 'OK' "$ImageModelCode · 参考图上限 $refMax · edit=$($m.features.edit) · 输出上限 $($m.constraints.max_output_count)"
}

# 3) 本月额度（0 或缺失表示不限）
Try-Step '图片额度' {
  $r = Invoke-WebRequest -Uri "$GatewayBase/internal/ai/v1/quota" -Headers $auth -TimeoutSec 15
  $q = $r.Content | ConvertFrom-Json
  Add-Row '图片额度' 'OK' ("used={0} limit={1}" -f $q.used, $q.limit)
}

# 4) execution 的网络策略与视频参考图转存是否装配（这两项只在启动日志里看得出来）
Try-Step 'execution 出站策略' {
  if (-not (Test-Path -LiteralPath $ExecutionLog)) { throw "找不到 execution 日志：$ExecutionLog" }
  $tail = Get-Content -LiteralPath $ExecutionLog -Tail 400
  $policy = $tail | Select-String -Pattern '"msg":"upstream SSRF policy"' | Select-Object -Last 1
  if (-not $policy) { throw '日志里没有启动策略行（进程刚起？）' }
  if ($policy.Line -notmatch '"allow_private":true') {
    throw 'EXECUTION_ALLOW_PRIVATE_UPSTREAM 未开启：本机立绘当参考图会被 SSRF 拦截'
  }
  Add-Row 'execution 出站策略' 'OK' 'allow_private=true'
}
Try-Step '视频参考图转存' {
  $tail = Get-Content -LiteralPath $ExecutionLog -Tail 400
  $up = $tail | Select-String -Pattern 'video reference uploader enabled' | Select-Object -Last 1
  if (-not $up) { throw '未装配 VideoRefs（缺 OSS_* 配置）：视频会因「参考图在本机」失败' }
  Add-Row '视频参考图转存' 'OK' ($up.Line -replace '.*"public_base":"([^"]+)".*', 'public_base=$1')
}

# 5) 资产内容是否能被「无鉴权」读出来 —— execution 抓参考图时就是不带任何头的
Try-Step '资产内容可匿名读取' {
  $h = @{ 'X-Workspace-Id' = $WorkspaceId; 'X-Actor-Id' = $ActorId }
  $proj = 'proj_26ff64f64d7d49beb4fab135952e3fd2'
  $ep = "$proj-ep-1"
  $body = (Invoke-WebRequest -Uri "$BffBase/api/v1/comic-projects/$proj/episodes/$ep/assets" -Headers $h -TimeoutSec 20).Content | ConvertFrom-Json
  $assets = if ($body.items) { $body.items } else { $body }
  $first = $assets | Where-Object { $_.image_url } | Select-Object -First 1
  if (-not $first) { throw '本集没有带图的资产，无法验证' }
  # image_url 里的 ast_xxx 才是文件 id；assets/{id}/content 要的是文件 id，不是资产 id
  $fileId = ([regex]::Match($first.image_url, '(ast_[0-9a-z]+)')).Groups[1].Value
  if (-not $fileId) { throw "无法从 image_url 取文件 id：$($first.image_url)" }
  $url = "$BffBase/api/v1/assets/$fileId/content"
  $r = Invoke-WebRequest -Uri $url -TimeoutSec 20
  if ($r.StatusCode -ne 200) { throw "无鉴权读取 $($r.StatusCode)" }
  # PS7 里 headers 取出来可能是数组，先归一成字符串再判断
  $ct = @($r.Headers['Content-Type']) -join ','
  if (-not $ct.StartsWith('image/')) { throw "Content-Type=$ct" }
  Add-Row '资产内容可匿名读取' 'OK' "$fileId → $($r.RawContentLength) B（$ct）"
}

# 6) 对象存储公网入口（视频上游要自己来拉图）
Try-Step '对象存储公网入口' {
  $r = Invoke-WebRequest -Uri "$OssPublicBase/" -Method Head -TimeoutSec 15 -SkipHttpErrorCheck
  if ($r.StatusCode -ge 500) { throw "入口返回 $($r.StatusCode)" }
  Add-Row '对象存储公网入口' 'OK' "$OssPublicBase → $($r.StatusCode)（404/403 属正常：根路径无对象）"
}

# 7) 有没有卡住的在途任务（前端「生成中」不动通常是它）
Try-Step '在途任务' {
  $h = @{ 'X-Workspace-Id' = $WorkspaceId; 'X-Actor-Id' = $ActorId }
  $body = (Invoke-WebRequest -Uri "$BffBase/api/v1/tasks" -Headers $h -TimeoutSec 20).Content | ConvertFrom-Json
  $tasks = if ($body.items) { $body.items } else { $body }
  $running = @($tasks | Where-Object { $_.status -in 'queued', 'running', 'processing' })
  Add-Row '在途任务' 'OK' "$($running.Count) 个在途（共 $($tasks.Count) 条）"
}

$rows | Format-Table -AutoSize -Wrap | Out-String | Write-Output
$bad = @($rows | Where-Object { $_.结果 -ne 'OK' })
if ($bad.Count -gt 0) {
  Write-Output ("有 {0} 项未通过：{1}" -f $bad.Count, ($bad.检查 -join '、'))
  exit 1
}
Write-Output '全部通过：这条链路在「提交前」的前置条件都满足。'

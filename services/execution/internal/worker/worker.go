// Package worker 承载 execution 的异步任务执行面：worker 主循环、任务执行、
// 审计终态写回、重试/死信策略与审计保留期清理。
//
// 高内聚：worker 的全部业务收敛在本包；cmd/server 只做装配
// （BE-LAYER-002：cmd 只装配，不含业务）。
package worker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"math/rand"
	"net/http"
	"sync"
	"time"

	"shotdesigner/services/execution/internal/alert"
	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/breaker"
	"shotdesigner/services/execution/internal/budget"
	"shotdesigner/services/execution/internal/catalog"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/engine"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/shared/observability"
)

// Logger 是 worker/审计链路的统一结构化日志器（W5：可观测性深化）。
// 包级初始化（LOG_LEVEL 环境变量在进程早期已就绪）；cmd 装配时复用同一实例。
var Logger = observability.NewJSONLogger("execution")

// jobPayload is the structured payload stored in job.intent_payload for model execution jobs.
type jobPayload struct {
	ModelID string                 `json:"modelId"`
	Runtime map[string]interface{} `json:"runtime"`
	Result  map[string]interface{} `json:"result"`
}

// wsOf 取 job 的工作区：Phase C 之前 worker 拿不到它，只能硬编码/用哨兵值。
// 兼容历史行（没有 workspace_id）时仍退回哨兵值，但**日志里可见**（不静默）。
func wsOf(j job.Job) string {
	if j.WorkspaceID == "" {
		return audit.SystemWorkspace
	}
	return j.WorkspaceID
}

// 执行面枚举（ADR-011 P1）。空值视为 legacy：老部署不写这个变量也要照常跑。
const (
	UpstreamLegacy      = "legacy"
	UpstreamModelCenter = "modelcenter"
)

// Options 是执行面的装配结果。零值 = legacy，行为与切换前完全一致。
type Options struct {
	Upstream    string
	ModelCenter ModelCenterOptions
}

// 各类 job 的执行超时：图片/视频等外部异步任务，网关最长轮询 45 分钟，
// 业务侧必须比被等待方活得久，否则会把「上游还在跑」误判成失败。
// 2026-12-02 现场：静帧 job 撞上 10 分钟上限被判失败，网关任务其实还在轮询。
const (
	defaultJobTimeout = 10 * time.Minute
	asyncJobTimeout   = 60 * time.Minute
)

func jobTimeout(kind string) time.Duration {
	switch kind {
	case "image", "video":
		return asyncJobTimeout
	default:
		return defaultJobTimeout
	}
}

// Run 是 worker 主循环：轮询队列 → 翻转 queued→running → 执行 → 审计终态。
// 由 cmd 以 goroutine 启动（并发闸门与容量由调用方装配）。
// brk 是单元熔断 Store（T4）；为 nil 时熔断语义不生效（fail-open）。
// holds 是预算预扣/结算状态机（T3）；为 nil 时不预扣（fail-open）。
// Run 启动 worker 主循环。alertEval 为 nil 时 T11 告警不生效（fail-open）。
// opts 决定执行面（legacy / modelcenter）；零值即 legacy。
func Run(s job.Store, cat *catalog.Client, cred *creds.Client, client *http.Client, gate *job.Semaphore, as *audit.Store, brk *breaker.Store, holds budget.HoldsStore, alertEval *alert.Evaluator, opts Options) {
	ticker := time.NewTicker(2 * time.Second)
	defer ticker.Stop()
	// Track jobs currently being executed to avoid duplicate dispatch
	var executing sync.Map
	for range ticker.C {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		// Step 1: flip queued -> running
		if err := s.Advance(ctx, 10); err != nil {
			Logger.Warn("execution worker advance failed", slog.Any("err", err))
		}
		cancel()

		// Step 2: execute running jobs
		listCtx, listCancel := context.WithTimeout(context.Background(), 10*time.Second)
		jobs, err := s.ListRunning(listCtx, 10)
		listCancel()
		if err != nil {
			Logger.Warn("execution worker list running failed", slog.Any("err", err))
			continue
		}
		for _, j := range jobs {
			// Skip if already executing (prevents duplicate dispatch on each poll)
			if _, loaded := executing.LoadOrStore(j.ID, true); loaded {
				Logger.Info("job already executing, skipping", "job_id", j.ID)
				continue
			}
			// 闸门已满则本轮不派发：任务保持 running，下一轮 ticker 会再次列出
			// （因此必须先撤销 executing 标记，否则它会被永久视为「已在执行」）
			if !gate.TryAcquire() {
				executing.Delete(j.ID)
				Logger.Info("并发已达上限，本轮不派发", "cap", gate.Cap(), "job_id", j.ID)
				continue
			}
			Logger.Info("starting job", "job_id", j.ID)
			// 每个 job 自己的超时：图片/视频是异步上游任务，网关最长轮询 45 分钟，
			// 业务侧先于被等待方超时就等于白跑（2026-12-02：静帧 job 卡在 10 分钟上限被判失败，
			// 网关任务其实还在正常轮询）。给 60 分钟：45 分钟轮询 + 下载转存余量。
			jobCtx, jobCancel := context.WithTimeout(context.Background(), jobTimeout(j.Kind))
			go func(job job.Job, ctx context.Context, cancel context.CancelFunc) {
				defer cancel()
				defer gate.Release()
				defer executing.Delete(job.ID)
				Logger.Info("goroutine finished", "job_id", job.ID)
				executeJob(ctx, s, cat, cred, client, job, as, brk, holds, alertEval, opts)
			}(j, jobCtx, jobCancel)
		}
	}
}

// executeJob runs a single job through the engine and updates its status.
// brk 为 nil 时熔断语义不生效（fail-open）；holds 为 nil 时不预扣（fail-open）；
// alertEval 为 nil 时 T11 告警不生效（fail-open）。
func executeJob(ctx context.Context, s job.Store, cat *catalog.Client, cred *creds.Client, client *http.Client, j job.Job, as *audit.Store, brk *breaker.Store, holds budget.HoldsStore, alertEval *alert.Evaluator, opts Options) {
	// holdID 在模型解析后填入；panic/终态时据此退扣（fail-open：退扣失败只告警不阻断）。
	var holdID string
	defer func() {
		if r := recover(); r != nil {
			Logger.Info("execution worker: panic in job %s: %v", j.ID, r)
			auditTerminal(ctx, as, j, false, fmt.Sprintf("internal panic: %v", r), nil)
			_ = s.Complete(ctx, j.ID, false, nil, fmt.Sprintf("internal panic: %v", r))
			releaseHold(ctx, holds, holdID)
		}
		// T11：任务终态后评估该 workspace 错误率突增（告警，fail-open）。
		// 任务可能因重试而多次走到这里？不会——executeJob 每次执行只跑一次，
		// 重试是新的 executeJob 调用（job 重新入队）。窗口聚合在 DB 侧，天然防抖。
		if alertEval != nil && j.WorkspaceID != "" {
			alertCtx, alertCancel := context.WithTimeout(context.Background(), 5*time.Second)
			alertEval.EvaluateErrorRate(alertCtx, j.WorkspaceID)
			alertCancel()
		}
	}()

	// ADR-011 P1-c：执行面分流。只有图片任务迁到模型中心；其它 kind 仍走 legacy，
	// 并且**逐条打日志**说明没迁移——不做静默换路径（运维必须能看出来）。
	if opts.Upstream == UpstreamModelCenter {
		if j.Kind == "image" {
			executeImageViaModelCenter(ctx, s, opts.ModelCenter, j)
			return
		}
		if j.Kind == "video" {
			executeVideoViaModelCenter(ctx, s, opts.ModelCenter, j)
			return
		}
		Logger.Info("upstream: kind not migrated to model center yet, using legacy path", "job_id", j.ID, "kind", j.Kind)
	}

	if cat == nil || cred == nil {
		auditTerminal(ctx, as, j, false, "execution engine not configured", nil)
		_ = s.Complete(ctx, j.ID, false, nil, "execution engine not configured")
		return
	}
	// Parse payload
	var payload jobPayload
	if len(j.IntentPayload) > 0 && string(j.IntentPayload) != "null" {
		if err := json.Unmarshal(j.IntentPayload, &payload); err != nil {
			auditTerminal(ctx, as, j, false, "invalid job payload: "+err.Error(), nil)
			_ = s.Complete(ctx, j.ID, false, nil, "invalid job payload: "+err.Error())
			return
		}
	}
	if payload.ModelID == "" {
		auditTerminal(ctx, as, j, false, "missing modelId in payload", nil)
		_ = s.Complete(ctx, j.ID, false, nil, "missing modelId in payload")
		return
	}

	// Get model directory (use job workspace rather than a hardcoded dev workspace)
	// Phase C：用 job 自己的工作区（而不是硬编码）—— 多租户下否则会把 A 的 job
	// 拿去 B 的目录上解析、并用 B 的凭据去上游调用。
	jobWorkspace := j.WorkspaceID
	if jobWorkspace == "" {
		// 兼容历史行（000/早期 job 没写 workspace_id）：退回审计哨兵值，并在日志里显式可见
		Logger.Info("execution worker: job %s 没有 workspace_id（历史行），退回 %q", j.ID, audit.SystemWorkspace)
		jobWorkspace = audit.SystemWorkspace
	}
	// worker 是平台系统执行器，消费已鉴权提交的 job；job 不存用户角色（提交即授权）。
	// 目录读取所需最小角色是 viewer——用固定系统角色（与硬编码 actor 同一语义层，非用户自报），
	// 打通 worker 真实生成链路；job 未来若要携带用户角色做多租户精确审计，单独立项（Job 无 actor/role 字段）。
	dir, err := cat.Get(ctx, jobWorkspace, "user_dev", "viewer")
	if err != nil {
		// catalog 未命中：channel/provider 未知，传空（空串不覆盖，T1）。
		// 无上游 HTTP 状态码：statusCode=0（网络层语义，与 breaker.Classify(status=0) 一致）。
		failOrRetry(ctx, s, j, "catalog unavailable: "+err.Error(), as, "", "", holds, "", 0)
		return
	}
	// ADR-003 的候选解析：具体行 id 优先，否则按逻辑模型 id 取候选（priority 小者优先）。
	// 能力过滤传空 mode ⇒ **不过滤**，依据（实测，非猜测）：
	//   - 模型执行载荷 jobPayload（本文件）只有 modelId/runtime/result，**没有 mode 字段**；
	//     /v1/generate 的异步写入口也只写 {"modelId","runtime","metadata"}（见 handlers_generate.go
	//     异步分支的 payloadBytes），存量历史行更没有 ⇒ worker 这里根本拿不到"请求的模式"，
	//     拿不到依据就不做断言。
	//     （通用任务端点 /internal/v1/tasks 的载荷虽由调用方原样提供，但 jobPayload 不解析 mode 键，
	//     所以同样拿不到；要用上它得先给模型执行载荷的 schema 加字段。）
	//   ⚠ 已知不一致（本卡范围外，如实记录）：异步提交时 handlers_generate **带 mode 过滤**挑预派发
	//     候选（并据此算 __request_path），而这里不过滤 ⇒ 若某逻辑模型的首选候选声明了 modes 且不含
	//     该 mode，提交端与 worker 端可能选中不同候选。当前数据下不可达（两个逻辑模型各只有一个候选
	//     且都未声明 modes），但多候选 + 声明 modes 落地后需要给载荷补 mode 键。
	candidates, resolveErr := catalog.ResolveFor(dir, payload.ModelID, "")
	if resolveErr != nil {
		// 文案与改动前**逐字一致**：存量排障文档与断言依赖它。
		// 具体原因（既非行 id 也无启用候选）由 Resolve 的错误类型承载，另有单测覆盖。
		const msg = "model not found in directory"
		auditTerminal(ctx, as, j, false, msg, nil)
		_ = s.Complete(ctx, j.ID, false, nil, msg)
		return
	}
	// T4 单元熔断：冷却中的候选从序列剔除（不消耗尝试次数）。全部冷却 ⇒ 显式失败
	// （fail-open：brk 为 nil 或 DB 故障时原样放行，见 breaker.Store.FilterHealthy）。
	if brk != nil {
		var units []breaker.Unit
		for _, c := range candidates {
			units = append(units, breaker.Unit{ChannelID: c.ChannelID, ProviderModel: c.ProviderModel})
		}
		healthy, filterErr := brk.FilterHealthy(ctx, units)
		if errors.Is(filterErr, breaker.ErrUnitCooling) {
			auditTerminal(ctx, as, j, false, "all candidate units are cooling", nil)
			_ = s.Complete(ctx, j.ID, false, nil, "all candidate units are cooling")
			return
		}
		if filterErr != nil {
			// fail-open：DB 故障时放行全部候选（FilterHealthy 已返回原序列），仅告警
			Logger.Warn("breaker filter degraded, fail-open", "job_id", j.ID, "err", filterErr)
		}
		// 按健康单元重建候选（保持原 routePriority 顺序）
		healthySet := make(map[string]bool, len(healthy))
		for _, h := range healthy {
			healthySet[h.String()] = true
		}
		filtered := candidates[:0]
		for _, c := range candidates {
			key := breaker.Unit{ChannelID: c.ChannelID, ProviderModel: c.ProviderModel}.String()
			if healthySet[key] {
				filtered = append(filtered, c)
			}
		}
		candidates = filtered
	}
	// P3-2 失败切换：异步 worker 的重试由 job 的 attempt 机制驱动（failOrRetry + j.Attempt，
	// 已存在且持久化），因此这里按尝试次数**推进候选**即可 —— 第一次用首选，重试即换备用。
	// 不在这里再套一层同步循环：那会把这段长流程重构得更脆，而收益相同。
	chosen := catalog.PickForAttempt(candidates, j.Attempt)
	model := &chosen
	// T0：命中模型的权威成本（异步终态回写审计用；CostAmount=nil 表示未校准，
	// 保持 0 + 空 unit 的"预估"口径 —— T2 报表据此区分已校准/预估）。
	var hitCost float64
	var hitUnit string
	if model.CostAmount != nil {
		hitCost = *model.CostAmount
		hitUnit = model.CostUnit
	}
	// T1：命中模型即知供给单元（渠道×模型）——异步审计行终态补齐 channel_id/provider_model
	// （submit-time 行提交时未知；T2 报表按供给单元聚合依赖此字段）。
	hitChannelID := model.ChannelID
	hitProviderModel := model.ProviderModel
	if model.ProtocolTemplateID == "" {
		auditTerminal(ctx, as, j, false, "model has no protocol template", nil)
		_ = s.Complete(ctx, j.ID, false, nil, "model has no protocol template")
		return
	}
	var tmpl *catalog.Template
	for i := range dir.Templates {
		if dir.Templates[i].ID == model.ProtocolTemplateID {
			tmpl = &dir.Templates[i]
			break
		}
	}
	if tmpl == nil {
		auditTerminal(ctx, as, j, false, "protocol template not found", nil)
		_ = s.Complete(ctx, j.ID, false, nil, "protocol template not found")
		return
	}

	// Get credentials
	credentials, err := cred.Reveal(ctx, jobWorkspace, model.ChannelID)
	if err != nil {
		auditTerminal(ctx, as, j, false, "credentials missing: "+err.Error(), nil)
		_ = s.Complete(ctx, j.ID, false, nil, "credentials missing: "+err.Error())
		return
	}

	// T3 预算预扣（TASK-MODEL-005）：异步任务执行前按模型权威价【预扣估算上限】。
	// 预扣即封顶 —— 未结算预扣计入"已用"（校验叠加），防并发提交同时放行超支。
	// 预扣按 day 周期落行（created_at 决定归属；Outstanding 按当日/当月窗口合计）。
	// holds 为 nil（预算关闭）或预扣失败 → fail-open：放行执行 + 告警（不阻断任务）。
	if holds != nil && hitCost > 0 {
		hr, holdErr := holds.Hold(ctx, budget.HoldRecord{
			JobID: j.ID, WorkspaceID: jobWorkspace, Period: "day",
			HoldAmount: hitCost,
		})
		if holdErr != nil {
			Logger.Warn("budget: hold unavailable, fail-open", "job_id", j.ID, "error", holdErr)
		} else {
			holdID = hr.ID
		}
	}

	// 将 aspect_ratio 转换为 size（OpenAI Images API 只接受 size 参数）
	aspectSizeMap := map[string]string{
		"1:1":  "1024x1024",
		"2:3":  "1024x1536",
		"3:4":  "1024x1365",
		"9:16": "1024x1792",
		"16:9": "1792x1024",
		"4:3":  "1152x896",
		"3:2":  "1536x1024",
	}
	if ar, ok := payload.Runtime["aspect_ratio"].(string); ok && ar != "" {
		if size, ok := aspectSizeMap[ar]; ok {
			payload.Runtime["size"] = size
			Logger.Info("execution worker: aspect_ratio=%s -> size=%s", ar, size)
		}
	}

	// Determine request path from runtime (set by generate handler via mapping engine)
	// This avoids hardcoded path switching — the mapping engine decides the path based on mode
	finalRequestPath := model.RequestPath
	if rp, ok := payload.Runtime["__request_path"].(string); ok && rp != "" {
		finalRequestPath = rp
	}

	req := engine.RunRequest{
		ChannelID:        model.ChannelID,
		ProviderModel:    model.ProviderModel,
		ProtocolTemplate: engine.Template{ID: tmpl.ID, Label: tmpl.Label, Method: tmpl.Method, RequestPath: tmpl.RequestPath, Params: tmpl.Params, ResponseParams: tmpl.ResponseParams, Async: tmpl.Async, RequestTemplate: tmpl.RequestTemplate},
		ModelParams:      model.Params,
		ModelRequestPath: finalRequestPath,
		Runtime:          payload.Runtime,
	}

	// Check if async
	var asyncCfg struct {
		Enabled bool `json:"enabled"`
	}
	isAsync := len(tmpl.Async) > 0 && json.Unmarshal(tmpl.Async, &asyncCfg) == nil && asyncCfg.Enabled

	var result engine.RunResult
	// credentials is already engine.Credentials (including the data-driven
	// AuthHeader/AuthPrefix knobs), so pass it through untouched.
	if isAsync {
		result, err = engine.RunAsync(ctx, credentials, req, client)
	} else {
		result, err = engine.Run(ctx, credentials, req, client)
	}

	if err != nil {
		// T4 表 3-1：按错误码分类决定重试/切换/直返。
		// 硬 4xx（400/401/403/404/422）不重试不切换 ⇒ 直接终态（不白白消耗 attempt）；
		// 软 4xx / 5xx / 超时 / 网络层 ⇒ 计入失败计数并走既有 failOrRetry（切换=换候选重试）。
		cls := breaker.Classify(result.Status, false)
		// T11：引擎失败的上游 HTTP 状态码写入审计（错误码分布数据源；0=网络层）。
		statusCode := int(result.Status)
		enteredCooldown := false
		if brk != nil {
			switch cls {
			case breaker.ClassHard4xx, breaker.ClassContentSafety:
				// 不计数（不是渠道故障；重试/换渠道无意义）
			default:
				enteredCooldown = brk.RecordFailure(ctx, breaker.Unit{ChannelID: hitChannelID, ProviderModel: hitProviderModel})
			}
		}
		switch cls {
		case breaker.ClassHard4xx, breaker.ClassContentSafety:
			// 硬失败：直返，不重试（表 3-1）。终态审计行补齐供给单元（T1）。
			msg := "model call failed: " + err.Error()
			auditTerminalWithStatus(ctx, as, j, false, msg, nil, statusCode)
			_ = s.Complete(ctx, j.ID, false, nil, msg)
			releaseHold(ctx, holds, holdID)
			return
		default:
			// T1：引擎失败但模型已命中 —— 终态审计行补齐 channel/provider（供给单元）
			failOrRetry(ctx, s, j, err.Error(), as, hitChannelID, hitProviderModel, holds, holdID, statusCode)
			// T11：本次失败使单元进入冷却 ⇒ 熔断告警（fail-open，不阻断）
			if enteredCooldown {
				alertBreaker(ctx, alertEval, j.WorkspaceID, hitChannelID, hitProviderModel)
			}
			return
		}
	}
	// T4：调用成功 ⇒ 重置该单元计数并清冷却（恢复）
	if brk != nil {
		brk.RecordSuccess(ctx, breaker.Unit{ChannelID: hitChannelID, ProviderModel: hitProviderModel})
	}

	// Store result
	payload.Result = result.Extracted
	resultBytes, marshalErr := json.Marshal(payload)
	if marshalErr != nil {
		Logger.Info("execution worker: job %s marshal payload error: %v", j.ID, marshalErr)
		auditTerminal(ctx, as, j, false, "marshal result error: "+marshalErr.Error(), nil)
		_ = s.Complete(ctx, j.ID, false, nil, "marshal result error: "+marshalErr.Error())
		return
	}
	extractedKeys := make([]string, 0, len(result.Extracted))
	for k := range result.Extracted {
		extractedKeys = append(extractedKeys, k)
	}
	Logger.Info("job result", "job_id", j.ID, "result_bytes", len(resultBytes), "extracted_keys", extractedKeys)

	// 关键检查：如果没有提取到任何图片URL，应该标记为failed，而不是succeeded
	if len(result.Extracted) == 0 {
		Logger.Warn("no image URL extracted, marking as failed", "job_id", j.ID)
		auditTerminalUsage(ctx, as, j, false, "model returned no image URL", resultBytes, result.Extracted, result.ElapsedMs, hitCost, hitUnit, hitChannelID, hitProviderModel, nil)
		_ = s.Complete(ctx, j.ID, false, resultBytes, "model returned no image URL")
		releaseHold(ctx, holds, holdID)
		return
	}

	auditTerminalUsage(ctx, as, j, true, "", resultBytes, result.Extracted, result.ElapsedMs, hitCost, hitUnit, hitChannelID, hitProviderModel, nil)
	// T3 结算：成功按实际成本结算，退 预扣-实际 差额（实际=权威价 hitCost）。
	// 结算失败 fail-open：仅告警，不阻断任务完成（任务已成功）。
	settleHold(ctx, holds, holdID, hitCost)

	completeErr := s.Complete(ctx, j.ID, true, resultBytes, "")
	if completeErr != nil {
		Logger.Info("execution worker: job %s complete error: %v", j.ID, completeErr)
	}
	Logger.Info("execution worker: job %s completed (model=%s)", j.ID, payload.ModelID)
}

// failOrRetry 用于**瞬态**失败（上游错误、内部依赖临时不可用）：
// 未达上限则退避重排，达到上限则进入死信。
// 配置类/永久性错误不走这里，而是直接 Complete(false) —— 否则会白白消耗尝试次数
// （例如「model not found」重试 3 次毫无意义）。
// holds/holdID：T3 预算预扣。终态（回退标记失败/死信）退扣；仅重试时不退（任务还在跑）。
// statusCode（T11）：引擎失败的上游 HTTP 状态码（错误码分布数据源）；重试中不使用，终态写入。
func failOrRetry(ctx context.Context, s job.Store, j job.Job, msg string, as *audit.Store, channelID, providerModel string, holds budget.HoldsStore, holdID string, statusCode int) {
	cfg := job.DefaultRetryConfig()
	// #nosec G404 -- math/rand 此处只用于重试退避的抖动（避免惊群），
	// 不参与令牌、密钥、会话 ID 等任何安全用途；用 crypto/rand 反而会给重试路径加系统调用开销。
	backoff := cfg.Backoff(j.Attempt, rand.New(rand.NewSource(time.Now().UnixNano())))
	retried, err := s.FailOrRetry(ctx, j.ID, msg, backoff.Seconds())
	switch {
	case err != nil:
		Logger.Warn("FailOrRetry 失败，回退为标记失败", "job_id", j.ID, slog.Any("err", err))
		// D2b：这是【终态】（回退为标记失败）
		// T1：命中模型后的失败终态也补齐 channel/provider（空串不覆盖，供 T2 按供给单元聚合）
		auditTerminalT(ctx, as, j, false, msg, nil, 0, 0, 0, 0, 0, "", channelID, providerModel, &statusCode)
		_ = s.Complete(ctx, j.ID, false, nil, msg)
		releaseHold(ctx, holds, holdID)
	case retried:
		Logger.Warn("第 N 次失败，稍后重试", "job_id", j.ID, "attempt", j.Attempt, "backoff", backoff.Round(time.Second).String(), "reason", msg)
		// 重试中：不退扣（任务还在队列里，预算继续封顶）
	default:
		Logger.Warn("重试耗尽，进入死信", "job_id", j.ID, "attempt", j.Attempt, "reason", msg)
		// D2b：这是【终态】（重试耗尽 → 死信）。
		// 上面的 case retried 分支【不写】—— 那个任务还会重试，不是终态；
		// 提前写会把"还在重试"记成"已失败"。
		// T1：命中模型后的死信终态同样补齐 channel/provider
		auditTerminalT(ctx, as, j, false, msg, nil, 0, 0, 0, 0, 0, "", channelID, providerModel, &statusCode)
		releaseHold(ctx, holds, holdID)
	}
}

// alertBreaker 触发熔断告警（T11）：单元进入冷却时调用。alertEval 为 nil 时不生效（fail-open）。
func alertBreaker(ctx context.Context, alertEval *alert.Evaluator, workspaceID, channelID, providerModel string) {
	if alertEval == nil || workspaceID == "" {
		return
	}
	unit := channelID
	if providerModel != "" {
		unit = channelID + "/" + providerModel
	}
	alertEval.NotifyBreaker(ctx, workspaceID, unit)
}

// settleHold 结算预扣（成功路径）：实际=权威价。失败 fail-open 仅告警（任务已成功）。
func settleHold(ctx context.Context, holds budget.HoldsStore, holdID string, actual float64) {
	if holds == nil || holdID == "" {
		return
	}
	if _, err := holds.Settle(ctx, holdID, actual); err != nil {
		Logger.Warn("budget: settle failed (fail-open)", "hold_id", holdID, "error", err)
	}
}

// releaseHold 退扣（失败/取消/panic 终态路径）：全部退还。失败 fail-open 仅告警。
func releaseHold(ctx context.Context, holds budget.HoldsStore, holdID string) {
	if holds == nil || holdID == "" {
		return
	}
	if _, err := holds.Release(ctx, holdID); err != nil {
		Logger.Warn("budget: release failed (fail-open)", "hold_id", holdID, "error", err)
	}
}

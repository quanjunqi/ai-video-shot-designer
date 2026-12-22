// Package worker 承载 execution 的异步任务执行面：worker 主循环、任务执行、
// 审计终态写回、重试/死信策略与审计保留期清理。
//
// 高内聚：worker 的全部业务收敛在本包；cmd/server 只做装配
// （BE-LAYER-002：cmd 只装配，不含业务）。
package worker

import (
	"context"
	"log/slog"
	"math/rand"
	"net/http"
	"shotdesigner/services/execution/internal/alert"
	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/breaker"
	"shotdesigner/services/execution/internal/budget"
	"shotdesigner/services/execution/internal/catalog"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/shared/observability"
	"sync"
	"time"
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

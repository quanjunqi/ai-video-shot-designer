// 本文件是 execution 的 modelcenter 执行分支（ADR-011 P1-c）：图片任务不再经自建网关
// （目录 → 渠道凭据 → 协议模板 → 引擎），而是直接调模型中心的统一内部接口。
//
// 流程（每一步都对应一个「丢了就得重发、重发就要重复计费」的坑）：
//
//	取工作区 Key → 参考图上传成模型中心私有文件（拿 file_id）→ 提交（202）→
//	立刻记 gateway_task_id → 轮询（unknown 不判终态）→ 下载 → 转存 asset → 终态
//
// 边界：
//   - 只处理 kind=image。其它 kind（interpret/split/video/audio）在开关打开时仍走 legacy，
//     每条都会打日志说明「未迁移」，不做静默换路径。
//   - Job终态与gateway_audit_logs由modelcenter审计store在同一事务同步，不伪造上游用量成本。
//   - 不预扣预算、不熔断：预算与熔断是网关的供给治理，模型中心自己负责额度。
//   - 提交结果未知时**不重发**，直接落失败并保留已记录的文件 id，交人工核实。
package worker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"shotdesigner/services/execution/internal/artifact"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/modelcenter"
	"strconv"
	"strings"
	"time"
)

// ModelCenterOptions 是 modelcenter 执行分支需要的依赖与部署配置（由 cmd 装配）。
type ModelCenterOptions struct {
	SilentVideo func(context.Context, []byte) ([]byte, error)
	// BaseURL 是模型中心基址（不含 /internal/ai/v1 前缀）。
	BaseURL string
	// ImageModelCode 是「图片能力 → 模型标识」的部署配置：只用于发请求，不回显、不进日志。
	ImageModelCode string
	// VideoModelCode 是「视频能力 → 模型标识」的部署配置（与图片分开：两者是不同的上游模型）。
	VideoModelCode string
	// PublicBaseURL 是浏览器可达的应用根地址（如 https://qjqhs.fun），
	// 用来把转存后的资产变成前端能直接 <img> 的绝对 URL。
	PublicBaseURL string
	// InternalBaseURL 是容器内可达的应用根地址（如 http://web-bff:8080）。
	// 数据里存的参考图是 PublicBaseURL 开头的，容器里那个 localhost 是它自己，
	// 所以下载前要把前缀换成这里；留空表示同机部署，不重写。
	InternalBaseURL string
	// Creds 用来取工作区在模型中心的访问 Key（明文只在内存）。
	Creds *creds.Client
	// HTTP 访问模型中心（内网目标，不套 SSRF 防护）。
	HTTP *http.Client
	// Downloader 下载参考图（URL 由用户提供 ⇒ 必须套 SSRF 防护）。
	Downloader *http.Client
	// Artifacts 把模型中心私有产物转存进 asset；modelcenter 分支必需。
	Artifacts *artifact.Client
	// VideoRefs 把本机/内网的视频参考图放到公网可读的对象存储。
	// 视频上游要自己来拉图，本机地址它取不到；未配置时视频任务会在提交前明确失败。
	VideoRefs RefUploader
	// ImageRefs is explicitly enabled for image models accepting URL references.
	// Nil retains the private-file transport for older/synchronous deployments.
	ImageRefs          RefUploader
	ImageReferenceMode string
	// PollInterval 是轮询间隔，零值用默认 3s（单测用它缩短等待）。
	PollInterval time.Duration
}

// pollInterval 返回实际轮询间隔。
func (o ModelCenterOptions) pollInterval() time.Duration {
	if o.PollInterval > 0 {
		return o.PollInterval
	}
	return mcPollInterval
}

const (
	mcPollInterval     = 3 * time.Second
	mcMaxResultBytes   = 64 << 20 // 单张产物上限，与模型中心下载上限同量级
	mcMaxReferenceByte = 20 << 20 // 参考图上限（参考图不是产物，足够用且更保守）
	mcWriteTimeout     = 10 * time.Second
)

// mcResultPayload 是 modelcenter 分支写进 jobs.result_payload 的结构。
// 刻意**不写 modelId**：应用侧不感知模型（Owner 第 5 条），前端只读 result 里的产物键。
type mcResultPayload struct {
	Runtime map[string]interface{} `json:"runtime,omitempty"`
	Result  map[string]any         `json:"result"`
}

// RefUploader 是「把一份素材放到公网对象存储」的最小接口（实现见 objstore.OSS）。
// 用接口而不是具体类型：单测不需要真连对象存储。
type RefUploader interface {
	Put(ctx context.Context, name string, data []byte, contentType string) (string, error)
}

// mcStore 是 modelcenter 分支需要的最小 job 存储面。
// 用接口而不是 job.Store 具体类型：这段流程的每个失败分支都要能被单测覆盖（不起数据库）。
type mcStore interface {
	GatewayTask(ctx context.Context, id string) (string, []string, error)
	RecordGatewayTask(ctx context.Context, id, taskID string, fileIDs []string) error
	Complete(ctx context.Context, id string, succeeded bool, resultPayload json.RawMessage, errMsg string) error
	FailOrRetry(ctx context.Context, id, errMsg string, backoffSeconds float64) (bool, error)
}

// executeImageViaModelCenter 执行一个图片任务。所有失败路径都自己落终态，不再回到 legacy。
func executeImageViaModelCenter(ctx context.Context, s mcStore, mc ModelCenterOptions, j job.Job) {
	if strings.TrimSpace(j.WorkspaceID) == "" {
		mcFail(ctx, s, j, "modelcenter: job has no workspace_id")
		return
	}
	// 产物要落进本项目/本集的资产库：没归属就没法落，也不能先花钱再失败
	// （真实事故：视频任务 project_id 为空，上游已生成 2.3MB 成片，落盘时才 422）。
	if strings.TrimSpace(j.ProjectID) == "" || strings.TrimSpace(j.EpisodeID) == "" {
		mcFail(ctx, s, j, "内部错误：任务缺少 project_id/episode_id，生成结果无处落盘。请在视频生产页重新发起（勿在此任务上重试）")
		return
	}
	var payload jobPayload
	if len(j.IntentPayload) > 0 && string(j.IntentPayload) != "null" {
		if err := json.Unmarshal(j.IntentPayload, &payload); err != nil {
			mcFail(ctx, s, j, "invalid job payload: "+err.Error())
			return
		}
	}
	runtime := payload.Runtime
	if runtime == nil {
		runtime = map[string]interface{}{}
	}
	prompt, _ := runtime["prompt"].(string)
	if strings.TrimSpace(prompt) == "" {
		mcFail(ctx, s, j, "missing prompt in payload.runtime")
		return
	}
	// 用哪个图片模型：任务里带来的 model_code 优先（阶段上选的就是它），否则退回部署配置。
	// 空值明确失败——不猜、不回落到别的模型（猜模型 = 悄悄换供应商花钱）。
	modelCode, err := mcModelCode(mc, runtime)
	if err != nil {
		mcFail(ctx, s, j, err.Error())
		return
	}

	// 断点续跑锚点：先读 019 两列。列不存在（迁移没跑）就直接失败并说清怎么修，
	// 绝不因为读不到就当作没提交过——那会重发、重复计费。
	taskID, knownFiles, err := s.GatewayTask(ctx, j.ID)
	if err != nil {
		mcFail(ctx, s, j, "cannot read gateway_task_id (apply migration 019_gateway_task.sql): "+err.Error())
		return
	}

	key, err := mc.Creds.GatewayKey(ctx, j.WorkspaceID)
	if err != nil {
		if errors.Is(err, creds.ErrGatewayKeyMissing) {
			mcFail(ctx, s, j, "工作区未配置模型中心访问 Key（请在设置里填写后再重试）")
			return
		}
		// 读 Key 失败是内部依赖问题：可重试，且此时一定还没提交，不存在重发风险。
		mcRetry(ctx, s, j, "modelcenter: reveal workspace key: "+err.Error())
		return
	}
	client := modelcenter.New(mc.BaseURL, key, mc.HTTP)

	// 已有 task id 说明是进程重启/重跑：只续查，不再提交。
	if taskID != "" {
		Logger.Info("modelcenter: resuming existing task", "job_id", j.ID, "gateway_task_id", taskID, "gateway_files", len(knownFiles))
		mcAwaitResult(ctx, s, mc, client, j, taskID, runtime, "image")
		return
	}

	// 参考图 / 原图 / 蒙版先上传成模型中心文件。这一步失败发生在提交之前，可安全重试。
	sourceID, maskID, refIDs, referenceURLs, err := mcPrepareImageReferences(ctx, mc, client, runtime, modelCode, j.ID)
	if err != nil {
		mcRetry(ctx, s, j, "modelcenter: upload reference images: "+err.Error())
		return
	}
	usedFiles := append(append([]string{}, refIDs...), nonEmpty(sourceID, maskID)...)
	if len(usedFiles) > 0 {
		// 先记文件 id：万一提交响应丢失，人工至少知道用了哪些文件。
		if err := s.RecordGatewayTask(ctx, j.ID, "", usedFiles); err != nil {
			mcFail(ctx, s, j, "modelcenter: record gateway file ids: "+err.Error())
			return
		}
	}

	// 网关契约里「编辑」与「参考生成」是两条互斥的路：
	//   edit     = 基于一张原图改（只收 source_file_id，**不接受**参考图）
	//   generate = 带参考图生成新图（收 reference_file_ids，上限由模型配置的 reference_max 决定）
	// 参考图不是原图：以前只要带参考图就发 edit，会被网关按「模型未开放编辑或原图参数不正确」拒掉。
	operation := "generate"
	if sourceID != "" && len(refIDs) > 0 {
		mcFail(ctx, s, j, "同一任务不能同时带原图与参考图：网关编辑只收原图，参考生成不接受原图")
		return
	}
	if sourceID != "" {
		operation = "edit"
	}
	in := mcImageInput(runtime, prompt, refIDs, sourceID, maskID)
	in.ReferenceImageURLs = referenceURLs

	// 幂等键用执行 Job 的 ID：同一 Job 重跑只会拿回同一个网关任务，不会二次计费。
	// 只有「确定没提交成功」的重试（连不上上游）才换带 attempt 后缀的键——
	// 那种情况下网关里那个任务已经是终态失败，复用旧键只会拿回同一条失败。
	task, err := client.CreateImageTask(ctx, modelCode, operation, in, submitIdempotencyKey(j))
	if err != nil {
		var apiErr *modelcenter.APIError
		if errors.As(err, &apiErr) && apiErr.Status >= 400 && apiErr.Status < 500 && !apiErr.ExecutionUncertain {
			// 明确的拒绝（鉴权/参数/额度）：重发没有意义。
			mcFail(ctx, s, j, "modelcenter rejected image task: "+apiErr.Code+": "+apiErr.Message)
			return
		}
		// 其余一律视为「结果未知」：请求可能已被受理并计费。不重发，留证据，交人工核实。
		mcFail(ctx, s, j, "modelcenter submit outcome unknown; NOT resubmitted: "+err.Error()+
			" (gateway_file_ids="+strings.Join(usedFiles, ",")+")")
		return
	}
	taskID = strings.TrimSpace(task.TaskID)
	if taskID == "" {
		mcFail(ctx, s, j, "modelcenter accepted but returned empty task_id")
		return
	}
	// 提交成功后**立刻**落锚点：这里失败的话，后续轮询与人工核实都没有 id。
	if err := s.RecordGatewayTask(ctx, j.ID, taskID, usedFiles); err != nil {
		mcFail(ctx, s, j, "modelcenter: accepted task "+taskID+" but failed to persist gateway_task_id: "+err.Error()+
			"; 需人工核实该任务，勿重发")
		return
	}
	Logger.Info("modelcenter: image task accepted", "job_id", j.ID, "gateway_task_id", taskID, "operation", operation)
	mcAwaitResult(ctx, s, mc, client, j, taskID, runtime, "image")
}

// mcAwaitResult 轮询到终态并落盘。unknown 不判终态（要核实原任务）；
// 等待超时也不重发——任务可能还在跑，重发就是重复计费。
// kind 决定产物怎么落（image/video）：只在交付这一步不同，提交与轮询完全一致。
func mcAwaitResult(ctx context.Context, s mcStore, mc ModelCenterOptions, client *modelcenter.Client, j job.Job, taskID string, runtime map[string]interface{}, kind string) {
	ticker := time.NewTicker(mc.pollInterval())
	defer ticker.Stop()
	// 交付失败只救回一次：救不回来就落失败，绝不退回「重新生成」。
	deliveryRecovered := false
	// 连不上上游时请网关续查的次数：已经提交的任务只能等结果，不能重发。
	recoveries := 0
	for {
		select {
		case <-ctx.Done():
			mcFail(ctx, s, j, "modelcenter: 等待任务超时/取消（gateway_task_id="+taskID+"，未重发；请在模型中心核实后再决定重试）")
			return
		case <-ticker.C:
		}
		t, err := client.GetTask(ctx, taskID)
		if err != nil {
			var apiErr *modelcenter.APIError
			if errors.As(err, &apiErr) && apiErr.Status >= 400 && apiErr.Status < 500 && apiErr.Status != http.StatusTooManyRequests {
				// 404/403 这类：任务 id 已经问不到了，继续轮询没有意义。
				mcFail(ctx, s, j, "modelcenter: 查询任务失败 "+apiErr.Code+"（gateway_task_id="+taskID+"）")
				return
			}
			// 5xx/网络/限流：读失败不等于任务失败，继续等。
			Logger.Warn("modelcenter: poll failed, keep waiting", "job_id", j.ID, "gateway_task_id", taskID, slog.Any("err", err))
			continue
		}
		switch t.State {
		case modelcenter.StateSucceeded:
			mcDeliver(ctx, s, mc, client, j, taskID, t, runtime, kind)
			return
		case modelcenter.StateFailed:
			code := ""
			if t.ErrorCode != nil {
				code = *t.ErrorCode
			}
			// Gateway acceptance is distinct from supplier submission. This
			// precise pair means its transport never established a connection.
			// Legacy tasks without a phase remain conservative below.
			if code == "UPSTREAM_CONNECT_FAILED" && t.Phase == "submitting" {
				mcFail(ctx, s, j, "模型中心连接上游失败，请求未送达上游（gateway_task_id="+taskID+"）；本次已停止，未自动重发")
				return
			}
			// 连不上上游：这里**已经拿到网关任务号**，提交早就成功了，上游可能已在生成、
			// 已在计费（2026-12-02 现场：轮询读不到上游被判失败，业务侧按「未计费」重发，
			// 上游其实在跑）。所以绝不重发：请网关把这条任务捞回轮询，免费续查。
			if code == "UPSTREAM_CONNECT_FAILED" || code == "UPSTREAM_RESULT_UNKNOWN" {
				if recoveries < mcResultRecoverLimit {
					recoveries++
					Logger.Warn("modelcenter: poll cannot reach upstream, asking gateway to resume (no regeneration)",
						"job_id", j.ID, "gateway_task_id", taskID, "code", code, "recovery", recoveries)
					if _, recErr := client.RecoverDelivery(ctx, taskID); recErr != nil {
						mcFail(ctx, s, j, "模型中心读不到上游结果（gateway_task_id="+taskID+"；上游可能已生成并计费，请勿重发）："+recErr.Error())
						return
					}
					continue
				}
				mcFail(ctx, s, j, "模型中心连不上上游、续查 "+strconv.Itoa(recoveries)+" 次仍未拿到结果（gateway_task_id="+taskID+"；上游可能已生成并计费，请勿直接重发，先在模型中心恢复结果）")
				return
			}
			// 交付失败 ≠ 生成失败：上游已经把图画出来了，只是模型中心把结果搬回来时断了
			// （CDN EOF 之类）。先请它重读上游结果——免费、不重新生成、不二次计费；
			// 救回后继续轮询拿文件。只救一次，失败就如实报错，不偷偷重发。
			if code == "IMAGE_DELIVERY_FAILED" && !deliveryRecovered {
				deliveryRecovered = true
				Logger.Info("modelcenter: delivery failed, requesting recovery (no regeneration)", "job_id", j.ID, "gateway_task_id", taskID)
				if _, recErr := client.RecoverDelivery(ctx, taskID); recErr != nil {
					mcFail(ctx, s, j, "modelcenter task failed: "+taskID+" "+code+"（免费救回失败："+recErr.Error()+"；上游已生成，请勿重发）")
					return
				}
				continue
			}
			mcFail(ctx, s, j, "modelcenter task failed: "+taskID+" "+code)
			return
		case modelcenter.StateUnknown:
			// 网关只在两种情况下把任务钉在 unknown：提交阶段没拿到上游任务号（上游可能已收单），
			// 或轮询到 45 分钟截止仍没拿到结果（上游可能仍在跑）。两种都是「无人知晓」，而且
			// 网关不会再推进，继续轮询只会让按钮一直转圈。如实报错、绝不重发，由人到模型中心核实；
			// 之后上游若真出结果，在模型中心恢复即可，不用重新计费。
			if t.ErrorCode != nil && *t.ErrorCode == "UPSTREAM_RESULT_UNKNOWN" {
				detail := "提交结果未知（未拿到上游任务号，上游可能已生成并计费）"
				if t.Phase != "submitting" {
					detail = "轮询超时仍未拿到结果（上游可能仍在生成并计费）"
				}
				mcFail(ctx, s, j, "modelcenter: "+detail+"（"+taskID+"）；请到模型中心核实或恢复结果，勿直接重发")
				return
			}
			// 其它 unknown 仍按「未核实」继续等，由 deadline 兜底。
			continue
		case modelcenter.StateQueued, modelcenter.StateProcessing:
			continue
		default:
			Logger.Warn("modelcenter: unexpected task state", "job_id", j.ID, "gateway_task_id", taskID, "state", t.State)
			continue
		}
	}
}

// mcDeliver 下载产物 → 转存 asset → 写结果。下载/转存失败都只影响交付，不影响「上游已成功」这个事实，
// 因此失败文案明确要求「恢复交付，不要重发」。
// kind=video 时落成视频资产并写 output.video_urls.N；图片仍写 output.image_urls.N。
func mcDeliver(ctx context.Context, s mcStore, mc ModelCenterOptions, client *modelcenter.Client, j job.Job, taskID string, t modelcenter.ImageTask, runtime map[string]interface{}, kind string) {
	if len(t.Files) == 0 {
		mcFail(ctx, s, j, "modelcenter task succeeded but returned no files ("+taskID+")")
		return
	}
	if mc.Artifacts == nil {
		mcFail(ctx, s, j, "modelcenter: asset client not configured; 上游已完成，请恢复交付而非重发")
		return
	}
	keyPrefix := "output.image_urls.%d"
	if kind == "video" {
		keyPrefix = "output.video_urls.%d"
	}
	assetKind := kind
	if t.OutputFormat != "" {
		if t.OutputFormat != "psd_zip" || kind != "image" || len(t.Files) != 1 {
			mcFail(ctx, s, j, "modelcenter: unsupported output format; recover original delivery rather than resubmit")
			return
		}
		assetKind = "other"
		keyPrefix = "output.layered_packages.%d.url"
	}
	result := map[string]any{}
	for i, f := range t.Files {
		body, contentType, err := mcDownloadFile(ctx, client, f.FileID)
		if err != nil {
			mcFail(ctx, s, j, "modelcenter: download file "+f.FileID+" failed: "+err.Error()+
				"（上游已完成，请恢复交付而非重发）")
			return
		}
		if err := mcCheckLayeredFile(t.OutputFormat, f, body, contentType); err != nil {
			mcFail(ctx, s, j, "modelcenter: "+err.Error()+"; recover original delivery rather than resubmit")
			return
		}
		res, err := mc.Artifacts.PersistContent(ctx, artifact.PersistOptions{
			WorkspaceID: j.WorkspaceID,
			ActorID:     "system:execution",
			ProjectID:   j.ProjectID,
			EpisodeID:   j.EpisodeID,
			Kind:        assetKind,
			Name:        fmt.Sprintf("%s-%d", j.ID, i+1),
		}, body, contentType)
		if err != nil {
			mcFail(ctx, s, j, "modelcenter: persist file "+f.FileID+" failed: "+err.Error()+
				"（上游已完成，请恢复交付而非重发）")
			return
		}
		url, err := mcPublicURL(mc.PublicBaseURL, res.AssetID)
		if err != nil {
			mcFail(ctx, s, j, "modelcenter: build public url: "+err.Error())
			return
		}
		result[fmt.Sprintf(keyPrefix, i)] = url
		if t.OutputFormat == "psd_zip" {
			mcLayeredResult(result, i, f, res.AssetID, t.ConfigID)
		}
		if kind == "video" && runtime["audio_policy"] == "silent" {
			result[fmt.Sprintf("output.source_video_urls.%d", i)] = url
			silentURL, err := mcSilentVideo(ctx, mc, j, i, body)
			if err != nil {
				delete(result, fmt.Sprintf(keyPrefix, i))
				mcSilentFailure(ctx, s, j, runtime, result, err)
				return
			}
			result[fmt.Sprintf(keyPrefix, i)] = silentURL
			result["output.audio_policy"] = "silent"
		}
	}

	raw, err := json.Marshal(mcResultPayload{Runtime: runtime, Result: result})
	if err != nil {
		mcFail(ctx, s, j, "marshal result: "+err.Error())
		return
	}
	Logger.Info("modelcenter: job completed", "job_id", j.ID, "gateway_task_id", taskID, "files", len(result))
	if err := s.Complete(ctx, j.ID, true, raw, ""); err != nil {
		Logger.Warn("modelcenter: complete failed", "job_id", j.ID, slog.Any("err", err))
	}
}

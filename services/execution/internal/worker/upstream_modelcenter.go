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
//   - 不写网关审计（gateway_audit_logs 属被删除的网关，P3 一起删）；任务终态仍写 jobs。
//   - 不预扣预算、不熔断：预算与熔断是网关的供给治理，模型中心自己负责额度。
//   - 提交结果未知时**不重发**，直接落失败并保留已记录的文件 id，交人工核实。
package worker

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"shotdesigner/services/execution/internal/artifact"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/modelcenter"
)

// ModelCenterOptions 是 modelcenter 执行分支需要的依赖与部署配置（由 cmd 装配）。
type ModelCenterOptions struct {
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
	sourceID, maskID, refIDs, err := mcUploadImages(ctx, mc, client, runtime, modelCode)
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
			// 连不上上游（请求没写出去）：上游没收到、没计费，可以放心重来。
			// 实测这条链路是「成串抖动」：要么连得上，要么连续几十秒连不上
			// （2026-12-02 探针 5 次里 1 次 dial 5s 超时），所以重试不能挤在一起，
			// 要按 mcConnectBackoff 拉开到约 1 分钟，让抖动窗口过去。
			if code == "UPSTREAM_CONNECT_FAILED" {
				if j.Attempt < mcConnectRetryLimit {
					mcRetryAfter(ctx, s, j, "模型中心连不上上游（请求未发出、未计费），自动重试", mcConnectRetryDelay(j.Attempt))
					return
				}
				mcFail(ctx, s, j, "模型中心连不上上游（请求未发出、未计费），重试 "+strconv.Itoa(j.Attempt)+" 次仍失败，可直接重新生成")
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
			// 提交阶段就「结果未知」且没拿到上游任务号：网关已经把它钉在 unknown，不会再推进，
			// 继续轮询只会让界面一直转圈（真实发生过：静帧按钮转 10 分钟以上）。
			// 这种情况上游可能已经收到并计费，所以只报错、不重发，由人到模型中心核实。
			if t.Phase == "submitting" && t.ErrorCode != nil && *t.ErrorCode == "UPSTREAM_RESULT_UNKNOWN" {
				mcFail(ctx, s, j, "modelcenter: 提交结果未知（"+taskID+"，未拿到上游任务号，上游可能已生成并计费）；请到模型中心核实后再决定，勿直接重发")
				return
			}
			// 其它 unknown（轮询阶段超时等）仍按「未核实」继续等，由 deadline 兜底。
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
	result := map[string]any{}
	for i, f := range t.Files {
		body, contentType, err := mcDownloadFile(ctx, client, f.FileID)
		if err != nil {
			mcFail(ctx, s, j, "modelcenter: download file "+f.FileID+" failed: "+err.Error()+
				"（上游已完成，请恢复交付而非重发）")
			return
		}
		res, err := mc.Artifacts.PersistContent(ctx, artifact.PersistOptions{
			WorkspaceID: j.WorkspaceID,
			ActorID:     "system:execution",
			ProjectID:   j.ProjectID,
			EpisodeID:   j.EpisodeID,
			Kind:        kind,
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

// mcUploadImages 把参考图/原图/蒙版上传成模型中心文件。返回的顺序与输入一致。
// modelCode 与提交时用的是同一个：模型中心按模型校验上传权限，两边不一致会被拒。
func mcUploadImages(ctx context.Context, mc ModelCenterOptions, client *modelcenter.Client, runtime map[string]interface{}, modelCode string) (sourceID, maskID string, refIDs []string, err error) {
	refs := mcURLList(runtime, "reference_images")
	for i, u := range refs {
		id, upErr := mcUploadOne(ctx, mc, client, u, fmt.Sprintf("reference-%d", i+1), modelCode)
		if upErr != nil {
			return "", "", nil, fmt.Errorf("reference[%d]: %w", i, upErr)
		}
		refIDs = append(refIDs, id)
	}
	if u, ok := runtime["source_image"].(string); ok && strings.TrimSpace(u) != "" {
		sourceID, err = mcUploadOne(ctx, mc, client, u, "source", modelCode)
		if err != nil {
			return "", "", nil, fmt.Errorf("source_image: %w", err)
		}
	}
	if u, ok := runtime["mask_image"].(string); ok && strings.TrimSpace(u) != "" {
		maskID, err = mcUploadOne(ctx, mc, client, u, "mask", modelCode)
		if err != nil {
			return "", "", nil, fmt.Errorf("mask_image: %w", err)
		}
	}
	return sourceID, maskID, refIDs, nil
}

func mcUploadOne(ctx context.Context, mc ModelCenterOptions, client *modelcenter.Client, rawURL, name, modelCode string) (string, error) {
	content, contentType, err := mcFetchImage(ctx, mc.Downloader, rawURL, mc.MaxImageBytes(), mc.PublicBaseURL, mc.InternalBaseURL)
	if err != nil {
		return "", err
	}
	f, err := client.UploadFile(ctx, modelCode, name, content, contentType)
	if err != nil {
		return "", err
	}
	return f.FileID, nil
}

// mcModelCode 决定这次用网关上的哪个图片模型。
// 任务 runtime 里的 model_code 优先（阶段上选的就是它）；没有才退回部署配置。
// 两者都空 ⇒ 明确失败，绝不猜一个模型去花钱。
func mcModelCode(mc ModelCenterOptions, runtime map[string]interface{}) (string, error) {
	if v, ok := runtime["model_code"].(string); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v), nil
	}
	if code := strings.TrimSpace(mc.ImageModelCode); code != "" {
		return code, nil
	}
	return "", errors.New("modelcenter: image model code is not configured (job runtime has no model_code)")
}

// MaxImageBytes 是参考图上限（测试与调用方共用同一口径）。
func (o ModelCenterOptions) MaxImageBytes() int64 { return mcMaxReferenceByte }

// mcFetchImage 读取参考图：支持 http(s) 与 data: URL；相对路径按应用根地址补齐。
// http(s) 走带 SSRF 防护的 Downloader（URL 由用户提供）。
func mcFetchImage(ctx context.Context, dl *http.Client, raw string, max int64, publicBase, internalBase string) ([]byte, string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, "", errors.New("empty image url")
	}
	if strings.HasPrefix(raw, "data:") {
		return decodeDataURL(raw, max)
	}
	u := raw
	if !strings.Contains(u, "://") {
		if strings.TrimSpace(publicBase) == "" {
			return nil, "", fmt.Errorf("relative image url %q needs APP_PUBLIC_BASE_URL", raw)
		}
		u = strings.TrimRight(publicBase, "/") + "/" + strings.TrimLeft(raw, "/")
	}
	// 容器化部署后「http://localhost:4300」在容器里指的是自己，拉不到资产。
	// 把对外地址前缀换成内网地址（web-bff / asset 的服务名），对外地址保持不变。
	u = rewriteInternalBase(u, publicBase, internalBase)
	parsed, err := url.Parse(u)
	if err != nil {
		return nil, "", fmt.Errorf("parse image url: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, "", fmt.Errorf("image url must be http(s) or data:, got %q", parsed.Scheme)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := dl.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("fetch image: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 200))
		return nil, "", fmt.Errorf("fetch image: upstream %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	buf, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if err != nil {
		return nil, "", fmt.Errorf("read image: %w", err)
	}
	if int64(len(buf)) > max {
		return nil, "", fmt.Errorf("image exceeds %d bytes", max)
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = http.DetectContentType(buf)
	}
	if len(buf) == 0 {
		return nil, "", errors.New("empty image body")
	}
	return buf, ct, nil
}

// rewriteInternalBase 把「对外地址前缀」换成「容器内可达前缀」。
// 只在两者都非空、且 URL 确实以对外前缀开头时改写；其余一律原样返回。
func rewriteInternalBase(raw, publicBase, internalBase string) string {
	publicBase = strings.TrimRight(strings.TrimSpace(publicBase), "/")
	internalBase = strings.TrimRight(strings.TrimSpace(internalBase), "/")
	if publicBase == "" || internalBase == "" || publicBase == internalBase {
		return raw
	}
	if raw == publicBase {
		return internalBase
	}
	if strings.HasPrefix(raw, publicBase+"/") {
		return internalBase + raw[len(publicBase):]
	}
	return raw
}

// decodeDataURL 只接受 base64 的 data URL（前端 canvas 截图多是这种形态）。
func decodeDataURL(raw string, max int64) ([]byte, string, error) {
	comma := strings.IndexByte(raw, ',')
	if comma < 0 {
		return nil, "", errors.New("malformed data url")
	}
	meta := raw[len("data:"):comma]
	if !strings.Contains(meta, ";base64") {
		return nil, "", errors.New("data url must be base64 encoded")
	}
	ct := strings.TrimSuffix(meta, ";base64")
	if ct == "" {
		ct = "application/octet-stream"
	}
	// 先按 base64 长度粗判上限，避免把超大 data URL 整个解码进内存。
	if int64(len(raw)-comma-1)/4*3 > max {
		return nil, "", fmt.Errorf("data url exceeds %d bytes", max)
	}
	buf, err := base64.StdEncoding.DecodeString(raw[comma+1:])
	if err != nil {
		return nil, "", fmt.Errorf("decode data url: %w", err)
	}
	if int64(len(buf)) > max {
		return nil, "", fmt.Errorf("image exceeds %d bytes", max)
	}
	return buf, ct, nil
}

// mcImageInput 只透传调用方真实给过的参数，不补默认值（平台默认由模型中心决定）。
func mcImageInput(runtime map[string]interface{}, prompt string, refIDs []string, sourceID, maskID string) modelcenter.ImageInput {
	in := modelcenter.ImageInput{Prompt: prompt}
	if v, ok := runtime["aspect_ratio"].(string); ok {
		in.AspectRatio = strings.TrimSpace(v)
	}
	if v, ok := runtime["resolution"].(string); ok {
		in.Resolution = strings.TrimSpace(v)
	}
	if v, ok := runtime["quality"].(string); ok {
		in.Quality = strings.TrimSpace(v)
	}
	// 宽高必须成对出现；只来一个就当没写，避免发出「半对」参数。
	if w, wok := mcInt(runtime["width"]); wok {
		if h, hok := mcInt(runtime["height"]); hok && w > 0 && h > 0 {
			in.Width = &w
			in.Height = &h
		}
	}
	if len(refIDs) > 0 {
		in.ReferenceFileIDs = refIDs
	}
	in.SourceFileID = sourceID
	in.MaskFileID = maskID
	return in
}

func mcInt(v interface{}) (int, bool) {
	switch n := v.(type) {
	case float64:
		if n == float64(int(n)) {
			return int(n), true
		}
	case int:
		return n, true
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return int(i), true
		}
	}
	return 0, false
}

// mcURLList 读 runtime 里的图片列表（兼容 [{url:...}] 与 ["url"] 两种写法）。
func mcURLList(runtime map[string]interface{}, key string) []string {
	v, ok := runtime[key].([]interface{})
	if !ok {
		return nil
	}
	var out []string
	for _, item := range v {
		switch it := item.(type) {
		case string:
			if strings.TrimSpace(it) != "" {
				out = append(out, it)
			}
		case map[string]interface{}:
			if u, ok := it["url"].(string); ok && strings.TrimSpace(u) != "" {
				out = append(out, u)
			}
		}
	}
	return out
}

func mcDownloadFile(ctx context.Context, client *modelcenter.Client, fileID string) ([]byte, string, error) {
	body, header, err := client.OpenFile(ctx, fileID)
	if err != nil {
		return nil, "", err
	}
	defer body.Close()
	buf, err := io.ReadAll(io.LimitReader(body, mcMaxResultBytes+1))
	if err != nil {
		return nil, "", err
	}
	if int64(len(buf)) > mcMaxResultBytes {
		return nil, "", fmt.Errorf("file exceeds %d bytes", mcMaxResultBytes)
	}
	if len(buf) == 0 {
		return nil, "", errors.New("empty file body")
	}
	ct := ""
	if header != nil {
		ct = header.Get("Content-Type")
	}
	if ct == "" {
		ct = http.DetectContentType(buf)
	}
	return buf, ct, nil
}

// mcPublicURL 把转存的资产变成浏览器可直接加载的绝对地址。
// 走 BFF 的 /api/v1/assets/{id}/content 代理（asset 内部地址对浏览器不可达）。
func mcPublicURL(publicBase, assetID string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(publicBase), "/")
	if base == "" {
		return "", errors.New("APP_PUBLIC_BASE_URL is not configured")
	}
	if strings.TrimSpace(assetID) == "" {
		return "", errors.New("empty asset id")
	}
	return base + "/api/v1/assets/" + url.PathEscape(assetID) + "/content", nil
}

func nonEmpty(vals ...string) []string {
	var out []string
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			out = append(out, v)
		}
	}
	return out
}

// mcFail 落终态失败。ctx 可能已超时/取消，因此终态写入用脱离取消的短超时上下文。
func mcFail(ctx context.Context, s mcStore, j job.Job, msg string) {
	Logger.Warn("modelcenter: job failed", "job_id", j.ID, "reason", msg)
	wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), mcWriteTimeout)
	defer cancel()
	if err := s.Complete(wctx, j.ID, false, nil, msg); err != nil {
		Logger.Warn("modelcenter: write terminal failure failed", "job_id", j.ID, slog.Any("err", err))
	}
}

// mcConnectRetryLimit：连不上上游（请求根本没发出、没计费）时的自动重试上限。
// 与提交前上传等差距很大：链路抖动是成串出现的，3 次挤在 30 秒内根本跨不过去。
const mcConnectRetryLimit = 6

// mcConnectBackoff：连不上上游时的等待梯度（第 1 次失败后等 3s，依次递增），
// 总窗口约 70 秒，足以跨过现场观测到的一分钟内成串失败。
var mcConnectBackoff = []time.Duration{3 * time.Second, 6 * time.Second, 12 * time.Second, 20 * time.Second, 30 * time.Second}

// mcConnectRetryDelay 返回第 attempt 次失败后应等待的时长；超出梯度表取最后一档。
func mcConnectRetryDelay(attempt int) time.Duration {
	if attempt < 1 {
		attempt = 1
	}
	if attempt > len(mcConnectBackoff) {
		return mcConnectBackoff[len(mcConnectBackoff)-1]
	}
	return mcConnectBackoff[attempt-1]
}

// submitIdempotencyKey 首次提交用 Job ID；只有「确定没提交成功」的重试才换
// 带 attempt 后缀的键，避免拿回网关里那条已经终态失败的任务。
func submitIdempotencyKey(j job.Job) string {
	if j.Attempt <= 1 {
		return j.ID
	}
	return fmt.Sprintf("%s-r%d", j.ID, j.Attempt)
}

// mcRetry 用于**提交之前**的瞬态失败：这时一定没提交，重试不会重复计费。
func mcRetry(ctx context.Context, s mcStore, j job.Job, msg string) {
	cfg := job.DefaultRetryConfig()
	backoff := cfg.Backoff(j.Attempt, nil)
	mcRetryAfter(ctx, s, j, msg, backoff)
}

// mcRetryAfter 与 mcRetry 相同，但由调用方指定等待时长（连不上上游时用固定梯度，
// 而不是指数退避：抖动窗口只有一两分钟，指数退避会先浪费在 5s/10s 上，后面又跳太远）。
func mcRetryAfter(ctx context.Context, s mcStore, j job.Job, msg string, backoff time.Duration) {
	retried, err := s.FailOrRetry(ctx, j.ID, msg, backoff.Seconds())
	if err != nil {
		mcFail(ctx, s, j, msg)
		return
	}
	if retried {
		Logger.Warn("modelcenter: retry later (submit not attempted)", "job_id", j.ID, "attempt", j.Attempt, "wait", backoff.String(), "reason", msg)
		return
	}
	// 重试耗尽：FailOrRetry 已把任务转入死信，这里不再重复写终态。
	Logger.Warn("modelcenter: retries exhausted, dead-lettered", "job_id", j.ID, "reason", msg)
}

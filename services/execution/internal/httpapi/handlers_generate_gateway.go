// 图片生成的网关分支：/v1/generate 遇到「阶段选出来的模型」时直接建 job，由 worker 的
// modelcenter 执行器跑（提交 → 轮询 → 下载 → 转存 asset），本文件只负责把请求翻译成
// worker 认识的 runtime。
//
// 为什么不在这里同步生图：交付（轮询/下载/转存/防重复计费）只应有一份实现。P1-c 的
// worker 分支已经把这套写全，handler 再抄一遍就是第二条会分叉的路径（本项目有事故史）。
//
// 只在 EXECUTION_UPSTREAM=modelcenter 且配置了网关地址时启用（见 Handler.GatewayImages）：
// 否则 worker 会把 job 交给 legacy 执行器，模型 id 解析不到 —— 宁可 503 说清楚，不静默错跑。
package httpapi

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"shotdesigner/services/execution/internal/job"
)

// generateRequest 是 /v1/generate 的请求体（handler 与网关分支共用同一个类型：
// 匿名 struct 的 tag 不同就不是同一类型，传参会编译不过）。
type generateRequest struct {
	ModelID    string         `json:"modelId"`
	Modality   string         `json:"modality"`
	Mode       string         `json:"mode"`
	Input      map[string]any `json:"input"`
	Parameters map[string]any `json:"parameters"`
	Metadata   map[string]any `json:"metadata"`
}

// generateImageViaGateway 把一次图片生成请求落成 kind=image 的 job，返回 202。
//
// modelCode 是阶段选出的 model_code（不是本仓库目录 id）；worker 会以它向模型中心提交。
// runtime 只搬运调用方真实给过的字段：prompt / aspect_ratio / width+height / resolution /
// quality / reference_images / source_image / mask_image —— 不补平台默认值。
func (h Handler) generateImageViaGateway(
	w http.ResponseWriter,
	r *http.Request,
	ws, actor string,
	in generateRequest,
	projectID, episodeID, assetID string,
	writeAudit func(status, jobID, errMsg string),
) {
	if strings.TrimSpace(in.ModelID) == "" {
		writeAudit("failed", "", "modelId is required")
		writeError(w, 422, "INVALID_GENERATE", "modelId is required")
		return
	}
	runtime, missing := gatewayImageRuntime(in.Input, in.Parameters)
	if missing != "" {
		writeAudit("failed", "", missing)
		writeError(w, 422, "INVALID_GENERATE", missing)
		return
	}
	if in.Mode == "image-to-image" {
		refs, _ := runtime["reference_images"].([]any)
		if len(refs) == 0 {
			writeAudit("failed", "", "image-to-image requires reference_images")
			writeError(w, 422, "MISSING_REFERENCE", "image-to-image/image-to-video requires reference_images")
			return
		}
	}
	// 阶段选的模型随任务走：worker 以它向模型中心提交（缺省才退回部署配置）。
	runtime["model_code"] = strings.TrimSpace(in.ModelID)

	payloadBytes, err := json.Marshal(map[string]any{
		"modelId":  in.ModelID,
		"runtime":  runtime,
		"metadata": in.Metadata,
	})
	if err != nil {
		writeAudit("failed", "", "marshal payload: "+err.Error())
		writeError(w, 500, "JOB_CREATE_FAILED", "marshal payload: "+err.Error())
		return
	}
	idempotencyKey := newJobIdempotencyKey()
	j, _, err := h.Store.Create(r.Context(), ws, actor, job.Input{
		Kind:           "image",
		Label:          "图片生成",
		IdempotencyKey: idempotencyKey,
		ProjectID:      projectID,
		EpisodeID:      episodeID,
		AssetID:        assetID,
		IntentPayload:  payloadBytes,
	})
	if err != nil {
		writeAudit("failed", "", err.Error())
		if errors.Is(err, job.ErrIdempotencyConflict) {
			// 同一个幂等键被拿去提交了不同内容：语义上不是「服务坏了」，用 409 + 明确码回答。
			writeError(w, http.StatusConflict, "IDEMPOTENCY_CONFLICT", "idempotency key reused with a different request")
			return
		}
		writeError(w, 500, "JOB_CREATE_FAILED", err.Error())
		return
	}
	writeAudit("queued", j.ID, "")
	writeJSON(w, http.StatusAccepted, map[string]any{
		"task_id":  j.ID,
		"status":   j.Status,
		"poll_url": "/internal/v1/tasks/" + j.ID,
	})
}

// gatewayImageRuntime 把统一请求翻译成 worker 的 runtime 键；返回缺失项的说明（空串表示齐了）。
func gatewayImageRuntime(input, parameters map[string]any) (map[string]any, string) {
	runtime := map[string]any{}
	prompt, _ := input["prompt"].(string)
	if strings.TrimSpace(prompt) == "" {
		return nil, "prompt is required"
	}
	runtime["prompt"] = prompt

	// parameters 优先，input 兜底：前端把尺寸/画质放 parameters，把参考图放 input。
	pick := func(key string) any {
		if v, ok := parameters[key]; ok {
			return v
		}
		return input[key]
	}
	for _, key := range []string{"aspect_ratio", "resolution", "quality", "width", "height"} {
		if v := pick(key); v != nil {
			runtime[key] = v
		}
	}
	if refs, ok := input["reference_images"].([]any); ok && len(refs) > 0 {
		runtime["reference_images"] = refs
	}
	// source / mask 兼容两种写法：字符串 URL，或 {url: "..."}。
	for _, key := range []string{"source_image", "mask_image"} {
		if v, ok := input[key]; ok {
			if u := imageURLOf(v); u != "" {
				runtime[key] = u
			}
		}
	}
	return runtime, ""
}

// generateVideoViaGateway 把一次视频请求落成 kind=video 的 job，返回 202。
//
// 与图片的差别在 runtime 白名单：视频只认 prompt / duration / resolution /
// reference_image_urls / reference_audio_urls / seed。宽高、张数、编辑、蒙版、
// 本地文件一律拒绝——上游工作流根本没有这些输入，收了就会在提交前悄悄丢掉。
func (h Handler) generateVideoViaGateway(
	w http.ResponseWriter,
	r *http.Request,
	ws, actor string,
	in generateRequest,
	projectID, episodeID string,
	writeAudit func(status, jobID, errMsg string),
) {
	if strings.TrimSpace(in.ModelID) == "" {
		writeAudit("failed", "", "modelId is required")
		writeError(w, 422, "INVALID_GENERATE", "modelId is required")
		return
	}
	runtime, missing := gatewayVideoRuntime(in.Input, in.Parameters)
	if missing != "" {
		writeAudit("failed", "", missing)
		writeError(w, 422, "INVALID_GENERATE", missing)
		return
	}
	runtime["model_code"] = strings.TrimSpace(in.ModelID)

	payloadBytes, err := json.Marshal(map[string]any{
		"modelId":  in.ModelID,
		"runtime":  runtime,
		"metadata": in.Metadata,
	})
	if err != nil {
		writeAudit("failed", "", "marshal payload: "+err.Error())
		writeError(w, 500, "JOB_CREATE_FAILED", "marshal payload: "+err.Error())
		return
	}
	idempotencyKey := newJobIdempotencyKey()
	j, _, err := h.Store.Create(r.Context(), ws, actor, job.Input{
		Kind:           "video",
		Label:          "视频生成",
		IdempotencyKey: idempotencyKey,
		ProjectID:      projectID,
		EpisodeID:      episodeID,
		IntentPayload:  payloadBytes,
	})
	if err != nil {
		writeAudit("failed", "", err.Error())
		if errors.Is(err, job.ErrIdempotencyConflict) {
			// 同一个幂等键被拿去提交了不同内容：语义上不是「服务坏了」，用 409 + 明确码回答。
			writeError(w, http.StatusConflict, "IDEMPOTENCY_CONFLICT", "idempotency key reused with a different request")
			return
		}
		writeError(w, 500, "JOB_CREATE_FAILED", err.Error())
		return
	}
	writeAudit("queued", j.ID, "")
	writeJSON(w, http.StatusAccepted, map[string]any{
		"task_id":  j.ID,
		"status":   j.Status,
		"poll_url": "/internal/v1/tasks/" + j.ID,
	})
}

// gatewayVideoRuntime 只搬视频契约里存在的键；缺参考图直接拒绝（工作流第 1 张是必填）。
func gatewayVideoRuntime(input, parameters map[string]any) (map[string]any, string) {
	runtime := map[string]any{}
	prompt, _ := input["prompt"].(string)
	if strings.TrimSpace(prompt) == "" {
		return nil, "prompt is required"
	}
	if v := input["width"]; v != nil {
		return nil, "video does not accept width/height"
	}
	if v := input["height"]; v != nil {
		return nil, "video does not accept width/height"
	}
	if v := input["count"]; v != nil {
		return nil, "video does not accept count (single clip only)"
	}
	runtime["prompt"] = prompt

	pick := func(key string) any {
		if v, ok := parameters[key]; ok {
			return v
		}
		return input[key]
	}
	for _, key := range []string{"duration", "resolution", "seed"} {
		if v := pick(key); v != nil {
			runtime[key] = v
		}
	}
	if value := pick("audio_policy"); value != nil {
		policy, ok := value.(string)
		if !ok || (policy != "silent" && policy != "preserve") {
			return nil, "audio_policy must be silent or preserve"
		}
		runtime["audio_policy"] = policy
	}
	if input["first_frame_url"] != nil || input["last_frame_url"] != nil || parameters["first_frame_url"] != nil || parameters["last_frame_url"] != nil {
		first, a := pick("first_frame_url").(string)
		last, b := pick("last_frame_url").(string)
		if !a || !b || strings.TrimSpace(first) == "" || strings.TrimSpace(last) == "" {
			return nil, "first_frame_url and last_frame_url are both required"
		}
		if pick("reference_image_urls") != nil || pick("reference_audio_urls") != nil {
			return nil, "explicit frames cannot mix reference arrays"
		}
		runtime["first_frame_url"], runtime["last_frame_url"] = first, last
		return runtime, ""
	}
	refs, _ := pick("reference_image_urls").([]any)
	if len(refs) == 0 {
		return nil, "reference_image_urls is required (at least 1 public http(s) url)"
	}
	runtime["reference_image_urls"] = refs
	if audios, ok := pick("reference_audio_urls").([]any); ok && len(audios) > 0 {
		runtime["reference_audio_urls"] = audios
	}
	return runtime, ""
}

// imageURLOf 取图片字段的 URL（字符串或 {url} 两种形状）。
func imageURLOf(v any) string {
	switch t := v.(type) {
	case string:
		return strings.TrimSpace(t)
	case map[string]any:
		if u, ok := t["url"].(string); ok {
			return strings.TrimSpace(u)
		}
	}
	return ""
}

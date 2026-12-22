// 文本（chat.text）执行：/internal/v1/tasks/run 的对话分支。
//
// 背景（ADR-011 + Owner 2026-11-24「A」）：阶段上配置的模型是模型中心的 model_code。
// 旧路径按本仓库目录解析 modelId，拿到 model_code 必然 404 MODEL_NOT_FOUND ——
// 这就是"阶段选模型看起来生效、实际跑不通"的缺口。
//
// 现在的判定很简单：runtime 里带 messages ⇒ 这是对话请求 ⇒ 一律走模型中心
// POST /internal/ai/v1/chat，不再回落到目录/渠道/协议模板。单轨，不双跑。
// 不认识的 payload（prompt 之类）继续走旧同步路径，那部分尚未迁移，如实保留。
//
// 响应刻意保持旧形状 {ok, run:{extracted:{...}}}：前端四处文本调用读的是
// extracted["choices.0.message.content"]，改形状会把界面一起改坏，而界面这次不动。
package httpapi

import (
	"errors"
	"fmt"
	"net/http"
	"time"

	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/modelcenter"
	"shotdesigner/shared/taskrun"
)

// chatHTTP 给对话单独的客户端：文本生成动辄几十秒，网关模型清单用的 30s 会把它掐断。
// 路由与客户端共用执行预算；Transport 沿用 DefaultTransport（连接可复用）。
var chatHTTP = &http.Client{Timeout: taskrun.Default}

// chatMessagesOf 从 runtime 里取 messages。
//
// 三个返回值分别是：消息、是否是对话请求、解析错误。
// "没有 messages 字段"不是错误（那是图片/其它 payload）；"有字段但形状不对"是错误——
// 静默丢掉它会让调用方以为模型没返回内容。
func chatMessagesOf(runtime map[string]any) ([]modelcenter.ChatMessage, bool, error) {
	raw, exists := runtime["messages"]
	if !exists || raw == nil {
		return nil, false, nil
	}
	list, ok := raw.([]any)
	if !ok {
		return nil, true, errors.New("runtime.messages must be an array")
	}
	if len(list) == 0 {
		return nil, true, errors.New("runtime.messages must not be empty")
	}
	out := make([]modelcenter.ChatMessage, 0, len(list))
	for i, item := range list {
		m, ok := item.(map[string]any)
		if !ok {
			return nil, true, fmt.Errorf("runtime.messages[%d] must be an object", i)
		}
		role, _ := m["role"].(string)
		content, _ := m["content"].(string)
		if role == "" {
			return nil, true, fmt.Errorf("runtime.messages[%d].role is required", i)
		}
		if content == "" {
			return nil, true, fmt.Errorf("runtime.messages[%d].content is required", i)
		}
		out = append(out, modelcenter.ChatMessage{Role: role, Content: content})
	}
	return out, true, nil
}

// runChat 把一次对话请求转给模型中心的流式通道，并把结果改写成旧同步响应形状。
//
// 失败如实透传：未绑 Key 409（未接入）、网关未配置 503、网关返回的错误码与文案原样带出。
// 不重试：文本重发就是重复计费。
func (h Handler) runChat(w http.ResponseWriter, r *http.Request, ws, modelCode string, msgs []modelcenter.ChatMessage) {
	if h.GatewayBaseURL == "" || h.Creds == nil {
		writeError(w, http.StatusServiceUnavailable, "GATEWAY_NOT_CONFIGURED", "model gateway is not configured")
		return
	}
	key, err := h.Creds.GatewayKey(r.Context(), ws)
	if err != nil {
		if errors.Is(err, creds.ErrGatewayKeyMissing) {
			writeError(w, http.StatusConflict, "GATEWAY_KEY_MISSING", "workspace has no model gateway key")
			return
		}
		writeError(w, http.StatusServiceUnavailable, "GATEWAY_KEY_UNAVAILABLE", "model gateway key unavailable")
		return
	}

	start := time.Now()
	client := *chatHTTP
	client.Timeout = taskrun.Effective(h.TaskRunTimeout)
	res, err := modelcenter.New(h.GatewayBaseURL, key, &client).ChatStream(r.Context(), modelCode, modelcenter.ChatInput{Messages: msgs})
	h.recordChatResult(r, ws, modelCode, len(msgs), res, err, time.Since(start))
	if err != nil {
		var apiErr *modelcenter.APIError
		if errors.As(err, &apiErr) {
			writeError(w, apiErr.Status, apiErr.Code, apiErr.Message)
			return
		}
		if errors.Is(err, modelcenter.ErrNotConfigured) {
			writeError(w, http.StatusServiceUnavailable, "GATEWAY_NOT_CONFIGURED", "model gateway is not configured")
			return
		}
		writeError(w, http.StatusServiceUnavailable, "GATEWAY_UNAVAILABLE", chatFailureMessage(describeChat(res, err)))
		return
	}

	elapsed := time.Since(start)
	d := elapsed.Round(time.Millisecond)
	if d == 0 && elapsed > 0 {
		d = time.Millisecond // 与 engine.RunResult 同一口径：测到了就不能写成 0
	}

	// 只把前端要读的键写进 extracted；用量未知保持缺省（不补 0）。
	extracted := map[string]any{
		"choices.0.message.role":    res.Output.Message.Role,
		"choices.0.message.content": res.Output.Message.Content,
		"choices.0.finish_reason":   res.Output.FinishReason,
		"model":                     res.ModelCode,
		"request_id":                res.RequestID,
	}
	if res.Usage.InputTokens != nil {
		extracted["usage.prompt_tokens"] = *res.Usage.InputTokens
	}
	if res.Usage.OutputTokens != nil {
		extracted["usage.completion_tokens"] = *res.Usage.OutputTokens
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"ok": true,
		"run": map[string]any{
			"status":    http.StatusOK,
			"extracted": extracted,
			"duration":  d.String(),
			"elapsedMs": int(d.Milliseconds()),
		},
	})
}

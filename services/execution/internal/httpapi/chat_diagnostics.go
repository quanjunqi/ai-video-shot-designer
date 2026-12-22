package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net"
	"net/http"
	"time"

	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/modelcenter"
	"shotdesigner/shared/observability"
)

type chatDiagnostics struct {
	Stage        string `json:"stage"`
	RequestID    string `json:"gateway_request_id,omitempty"`
	FinishReason string `json:"finish_reason,omitempty"`
	ContentBytes int    `json:"content_bytes"`
	HTTPStatus   int    `json:"http_status,omitempty"`
	InputTokens  *int   `json:"input_tokens"`
	OutputTokens *int   `json:"output_tokens"`
	TimedOut     bool   `json:"timed_out"`
	Cancelled    bool   `json:"cancelled"`
}

// Text slog handlers print *int as an address, so unwrap nullable usage first.
func chatTokenValue(tokens *int) any {
	if tokens == nil {
		return nil
	}
	return *tokens
}

func describeChat(res modelcenter.ChatResponse, err error) chatDiagnostics {
	d := chatDiagnostics{Stage: "complete", RequestID: modelcenter.SafeChatID(res.RequestID),
		FinishReason: modelcenter.SafeFinishReason(res.Output.FinishReason), ContentBytes: len(res.Output.Message.Content),
		InputTokens: res.Usage.InputTokens, OutputTokens: res.Usage.OutputTokens}
	if err == nil {
		d.HTTPStatus = http.StatusOK
		return d
	}
	d.Stage = "unknown"
	var failure *modelcenter.ChatFailure
	var apiErr *modelcenter.APIError
	if errors.As(err, &failure) {
		d.Stage = failure.Stage
		d.HTTPStatus = failure.HTTPStatus
	}
	if errors.As(err, &apiErr) {
		d.Stage = "gateway_error"
		d.HTTPStatus = apiErr.Status
	}
	var timeout net.Error
	d.TimedOut = errors.Is(err, context.DeadlineExceeded) || errors.As(err, &timeout) && timeout.Timeout()
	d.Cancelled = errors.Is(err, context.Canceled)
	return d
}

func chatFailureMessage(d chatDiagnostics) string {
	message := "未取得文本响应，请核对调用记录；不要自动重发。"
	switch d.Stage {
	case "transport":
		message = "读取模型网关响应失败，请核对调用记录；请求可能已经执行。"
	case "decode":
		message = "模型网关已返回，但响应不完整或无法解析；请核对调用记录。"
	case "empty_output":
		message = "模型调用已结束，但未返回可用正文；请检查模型输出配置和调用记录。"
	case "truncated_output":
		message = "模型达到输出上限，正文可能为空或不完整；请调整输出预算后再决定是否重新调用。"
	}
	if d.TimedOut {
		message = "等待模型网关响应超时，请核对调用记录；请求可能已经执行。"
	}
	if d.Cancelled {
		message = "文本请求等待已取消，请核对调用记录；请求可能已经执行。"
	}
	if d.RequestID != "" {
		message += "（网关请求：" + d.RequestID + "）"
	}
	return message
}

func chatAuditRecord(r *http.Request, ws, model string, count int, res modelcenter.ChatResponse, err error, elapsed time.Duration) audit.Log {
	d := describeChat(res, err)
	requestID := modelcenter.SafeChatID(observability.RequestIDFrom(r.Context()))
	if requestID == "" {
		requestID = genRequestID()
	}
	_, actor, _ := ctxOf(r)
	// Fixed metadata only: no prompt, generated body, endpoint or secret.
	requestJSON, _ := json.Marshal(struct {
		Messages int `json:"message_count"`
	}{count})
	responseJSON, _ := json.Marshal(d)
	// /tasks/run carries no product/project attribution; leave unknown values empty.
	l := audit.Log{RequestID: requestID, WorkspaceID: ws, UserID: actor, ModelID: model,
		Mode: "text-chat", RequestPayload: requestJSON, ResponsePayload: responseJSON, Status: "success", LatencyMs: int(elapsed.Milliseconds())}
	if d.InputTokens != nil {
		l.TokenInput = *d.InputTokens
	}
	if d.OutputTokens != nil {
		l.TokenOutput = *d.OutputTokens
	}
	if err != nil {
		l.Status = "failed"
		l.ErrorMessage = d.Stage
	}
	if d.HTTPStatus >= http.StatusBadRequest {
		l.StatusCode = &d.HTTPStatus
	}
	return l
}

func (h Handler) recordChatResult(r *http.Request, ws, model string, count int, res modelcenter.ChatResponse, err error, elapsed time.Duration) {
	l := chatAuditRecord(r, ws, model, count, res, err, elapsed)
	d := describeChat(res, err)
	slog.Info("chat response result", "request_id", l.RequestID, "gateway_request_id", d.RequestID,
		"model_code", model, "stage", d.Stage, "http_status", d.HTTPStatus, "finish_reason", d.FinishReason,
		"content_bytes", d.ContentBytes, "input_tokens", chatTokenValue(d.InputTokens), "output_tokens", chatTokenValue(d.OutputTokens),
		"timed_out", d.TimedOut, "cancelled", d.Cancelled, "elapsed_ms", l.LatencyMs)
	if h.AuditStore == nil {
		slog.Error("chat audit store unavailable", "request_id", l.RequestID)
		return
	}
	// Synchronous, bounded persistence also survives caller cancellation.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(r.Context()), 5*time.Second)
	defer cancel()
	if insertErr := h.AuditStore.Insert(ctx, l); insertErr != nil {
		slog.Error("chat audit insert failed", "request_id", l.RequestID)
	}
}

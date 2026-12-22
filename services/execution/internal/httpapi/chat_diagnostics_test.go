package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"shotdesigner/services/execution/internal/audit"
	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/modelcenter"
)

func TestRunChatOutputFailuresAreActionable(t *testing.T) {
	for _, tc := range []struct{ reason, content, want string }{
		{"stop", "", "未返回可用正文"},
		{"length", "private-generated-text", "达到输出上限"},
	} {
		t.Run(tc.reason, func(t *testing.T) {
			ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { _, _ = w.Write([]byte(`{"apiKey":"private-key"}`)) }))
			defer ws.Close()
			calls := 0
			gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				calls++
				w.Header().Set("Content-Type", "text/event-stream")
				_, _ = w.Write([]byte("event: start\ndata: {\"request_id\":\"gateway-r1\"}\n\n"))
				if tc.content != "" {
					_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"private-generated-text\"}\n\n"))
				}
				_, _ = w.Write([]byte("event: done\ndata: {\"finish_reason\":\"" + tc.reason + "\"}\n\n"))
			}))
			defer gw.Close()
			h := Handler{Creds: creds.NewClient(ws.URL, "svc"), GatewayBaseURL: gw.URL}
			rec := httptest.NewRecorder()
			h.runChat(rec, executionRequest(http.MethodPost, "/internal/v1/tasks/run", ""), "ws", "text", []modelcenter.ChatMessage{{Role: "user", Content: "private-prompt"}})
			body := rec.Body.String()
			if rec.Code != http.StatusServiceUnavailable || !strings.Contains(body, tc.want) || !strings.Contains(body, "gateway-r1") || calls != 1 {
				t.Fatalf("status=%d calls=%d body=%s", rec.Code, calls, body)
			}
			if strings.Contains(body, "private-") {
				t.Fatal("sensitive data leaked")
			}
		})
	}
}

func TestChatAuditMetadataAndFailureMessages(t *testing.T) {
	res := modelcenter.ChatResponse{RequestID: "gateway-r1", Output: modelcenter.ChatOutput{Message: modelcenter.ChatMessage{Content: "private-generated-text"}, FinishReason: "length"}}
	tokens := 4096
	if chatTokenValue(nil) != nil || chatTokenValue(&tokens) != 4096 {
		t.Fatal("token log must contain numbers or null, never a pointer")
	}
	res.Usage.OutputTokens = &tokens
	err := &modelcenter.ChatFailure{Stage: "truncated_output", HTTPStatus: http.StatusOK}
	r := executionRequest(http.MethodPost, "/internal/v1/tasks/run", "")
	l := chatAuditRecord(r, "ws", "text", 1, res, err, time.Second)
	if l.Status != "failed" || l.TokenOutput != 4096 || l.ErrorMessage != "truncated_output" || l.LatencyMs != 1000 {
		t.Fatalf("log=%+v", l)
	}
	if strings.Contains(string(l.ResponsePayload), "private-") || !strings.Contains(string(l.ResponsePayload), "gateway-r1") {
		t.Fatal("unsafe metadata")
	}
	if !strings.Contains(chatFailureMessage(chatDiagnostics{Stage: "decode"}), "无法解析") {
		t.Fatal("missing decode action")
	}
	if !strings.Contains(chatFailureMessage(chatDiagnostics{TimedOut: true}), "超时") {
		t.Fatal("missing timeout action")
	}
	if !strings.Contains(chatFailureMessage(chatDiagnostics{Cancelled: true}), "取消") {
		t.Fatal("missing cancel action")
	}
	d := describeChat(res, &modelcenter.APIError{Status: http.StatusForbidden})
	if d.Stage != "gateway_error" || d.HTTPStatus != http.StatusForbidden {
		t.Fatal("gateway status lost")
	}
	if errors.Is(err, context.Canceled) {
		t.Fatal("false cancelled")
	}
}

func TestChatAuditPersistsAfterCallerCancellation(t *testing.T) {
	pool := healthTestPool(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	r := executionRequest(http.MethodPost, "/internal/v1/tasks/run", "").WithContext(ctx)
	h := Handler{AuditStore: &audit.Store{Pool: pool}}
	h.recordChatResult(r, "ws-chat-audit", "text", 1, modelcenter.ChatResponse{RequestID: "r-safe"}, &modelcenter.ChatFailure{Stage: "empty_output", HTTPStatus: http.StatusOK}, time.Second)
	var status, mode, request, reply string
	if err := pool.QueryRow(context.Background(), `SELECT status,mode,request_payload::text,response_payload::text FROM gateway_audit_logs WHERE workspace_id=$1`, "ws-chat-audit").Scan(&status, &mode, &request, &reply); err != nil {
		t.Fatal(err)
	}
	if status != "failed" || mode != "text-chat" || !strings.Contains(request, "message_count") || !strings.Contains(reply, "empty_output") {
		t.Fatalf("audit=%s %s %s %s", status, mode, request, reply)
	}
}

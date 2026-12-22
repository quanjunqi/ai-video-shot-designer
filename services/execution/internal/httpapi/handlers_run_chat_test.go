// 文本执行单轨化：带 messages 的 /tasks/run 必须走模型中心 /chat，
// 且返回形状保持旧前端读的 extracted["choices.0.message.content"]。
package httpapi

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/services/execution/internal/creds"
)

func TestRunModelChatGoesToGateway(t *testing.T) {
	ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"apiKey":"gw-key"}`))
	}))
	defer ws.Close()

	var gotPath, gotModel string
	var gotStream bool
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		gotPath = r.URL.Path
		raw, _ := io.ReadAll(r.Body)
		var body map[string]any
		_ = json.Unmarshal(raw, &body)
		gotModel, _ = body["model_code"].(string)
		gotStream, _ = body["stream"].(bool)
		w.Header().Set("Content-Type", "text/event-stream")
		_, _ = w.Write([]byte("event: start\ndata: {\"request_id\":\"r-1\",\"model_code\":\"text-chat-default\",\"contract_version\":\"r1\",\"release_id\":\"rel-1\"}\n\n"))
		_, _ = w.Write([]byte("event: delta\ndata: {\"text\":\"{\\\"directorNote\\\":\\\"雾夜钟楼\\\"}\"}\n\n"))
		_, _ = w.Write([]byte("event: usage\ndata: {\"usage\":{\"input_tokens\":88,\"output_tokens\":21,\"source\":\"provider_reported\"}}\n\n"))
		_, _ = w.Write([]byte("event: done\ndata: {\"finish_reason\":\"stop\"}\n\n"))
	}))
	defer gw.Close()

	h := Handler{Token: "test-token", Creds: creds.NewClient(ws.URL, "svc"), GatewayBaseURL: gw.URL}
	rec := httptest.NewRecorder()
	body := `{"modelId":"text-chat-default","runtime":{"messages":[{"role":"user","content":"写一段导演解读"}]}}`
	h.runModel(rec, executionRequest(http.MethodPost, "/internal/v1/tasks/run", body))

	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if gotPath != "/internal/ai/v1/chat" {
		t.Fatalf("upstream path = %q", gotPath)
	}
	if gotModel != "text-chat-default" {
		t.Fatalf("model_code = %q", gotModel)
	}
	if !gotStream {
		t.Fatal("chat request did not ask model center for streaming")
	}
	var out struct {
		OK  bool `json:"ok"`
		Run struct {
			Status    int            `json:"status"`
			Extracted map[string]any `json:"extracted"`
		} `json:"run"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatalf("decode: %v", err)
	}
	if !out.OK || out.Run.Status != 200 {
		t.Fatalf("ok/status = %v/%d", out.OK, out.Run.Status)
	}
	if got, _ := out.Run.Extracted["choices.0.message.content"].(string); !strings.Contains(got, "雾夜钟楼") {
		t.Fatalf("extracted content = %q", got)
	}
	if txt, ok := out.Run.Extracted["choices.0.finish_reason"].(string); !ok || txt != "stop" {
		t.Fatalf("finish_reason = %v", out.Run.Extracted["choices.0.finish_reason"])
	}
	// 未知用量不补 0：这里上游给了具体值，应如实透出
	if v, _ := out.Run.Extracted["usage.prompt_tokens"].(float64); v != 88 {
		t.Fatalf("usage.prompt_tokens = %v", out.Run.Extracted["usage.prompt_tokens"])
	}
}

func TestRunModelChatWithoutGatewayKeyIsConflict(t *testing.T) {
	ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer ws.Close()

	h := Handler{Token: "test-token", Creds: creds.NewClient(ws.URL, "svc"), GatewayBaseURL: "http://127.0.0.1:1"}
	rec := httptest.NewRecorder()
	body := `{"modelId":"text-chat-default","runtime":{"messages":[{"role":"user","content":"hi"}]}}`
	h.runModel(rec, executionRequest(http.MethodPost, "/internal/v1/tasks/run", body))

	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "GATEWAY_KEY_MISSING") {
		t.Fatalf("want 409 GATEWAY_KEY_MISSING, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestRunModelChatWithoutGatewayConfigured(t *testing.T) {
	h := Handler{Token: "test-token", Creds: creds.NewClient("http://127.0.0.1:1", "svc")}
	rec := httptest.NewRecorder()
	body := `{"modelId":"text-chat-default","runtime":{"messages":[{"role":"user","content":"hi"}]}}`
	h.runModel(rec, executionRequest(http.MethodPost, "/internal/v1/tasks/run", body))

	if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), "GATEWAY_NOT_CONFIGURED") {
		t.Fatalf("want 503 GATEWAY_NOT_CONFIGURED, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestRunModelRejectsMalformedMessages(t *testing.T) {
	h := Handler{Token: "test-token"}
	for _, body := range []string{
		`{"modelId":"text-chat-default","runtime":{"messages":"hi"}}`,
		`{"modelId":"text-chat-default","runtime":{"messages":[]}}`,
		`{"modelId":"text-chat-default","runtime":{"messages":[{"role":"user"}]}}`,
	} {
		rec := httptest.NewRecorder()
		h.runModel(rec, executionRequest(http.MethodPost, "/internal/v1/tasks/run", body))
		if rec.Code != http.StatusUnprocessableEntity || !strings.Contains(rec.Body.String(), "INVALID_CHAT") {
			t.Fatalf("body %s: want 422 INVALID_CHAT, got %d: %s", body, rec.Code, rec.Body.String())
		}
	}
}

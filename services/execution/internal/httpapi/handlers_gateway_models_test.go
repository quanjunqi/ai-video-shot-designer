// A（Owner 2026-11-24）：阶段上「用网关上的哪一个模型」的数据源要如实报错，不能假装有模型。
package httpapi

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/services/execution/internal/creds"
)

// 未配置网关地址 → 503 GATEWAY_NOT_CONFIGURED（不回本地目录兜底）。
func TestGatewayModelsRequiresGateway(t *testing.T) {
	h := Handler{Token: "test-token", Creds: creds.NewClient("http://127.0.0.1:1", "svc")}
	rec := httptest.NewRecorder()
	h.gatewayModels(rec, executionRequest(http.MethodGet, "/internal/v1/gateway-models", ""))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("want 503, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "GATEWAY_NOT_CONFIGURED") {
		t.Fatalf("want GATEWAY_NOT_CONFIGURED, got %s", rec.Body.String())
	}
}

// 工作区没绑定 Key → 409 GATEWAY_KEY_MISSING（未接入而非故障）。
func TestGatewayModelsMissingKey(t *testing.T) {
	ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusNotFound)
	}))
	defer ws.Close()
	h := Handler{Token: "test-token", Creds: creds.NewClient(ws.URL, "svc"), GatewayBaseURL: "http://127.0.0.1:1"}
	rec := httptest.NewRecorder()
	h.gatewayModels(rec, executionRequest(http.MethodGet, "/internal/v1/gateway-models", ""))
	if rec.Code != http.StatusConflict {
		t.Fatalf("want 409, got %d", rec.Code)
	}
	if !strings.Contains(rec.Body.String(), "GATEWAY_KEY_MISSING") {
		t.Fatalf("want GATEWAY_KEY_MISSING, got %s", rec.Body.String())
	}
}

// 正常路径：Key 可取 + 网关返回清单 → 只转发白名单字段。
func TestGatewayModelsPassthrough(t *testing.T) {
	ws := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"apiKey":"gw-key"}`))
	}))
	defer ws.Close()
	gw := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/internal/ai/v1/models" {
			t.Errorf("unexpected upstream path %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer gw-key" {
			t.Errorf("gateway key not forwarded: %q", r.Header.Get("Authorization"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"items":[{"model_code":"h3-video-ref","display_name":"H3 参考生视频","capability":"video.generate"}],"next_cursor":null}`))
	}))
	defer gw.Close()

	h := Handler{
		Token:          "test-token",
		Creds:          creds.NewClient(ws.URL, "svc"),
		GatewayBaseURL: gw.URL,
	}
	rec := httptest.NewRecorder()
	h.gatewayModels(rec, executionRequest(http.MethodGet, "/internal/v1/gateway-models?capability=video.generate", ""))
	if rec.Code != http.StatusOK {
		t.Fatalf("want 200, got %d: %s", rec.Code, rec.Body.String())
	}
	body := rec.Body.String()
	for _, want := range []string{"h3-video-ref", "H3 参考生视频", "video.generate"} {
		if !strings.Contains(body, want) {
			t.Fatalf("want %q in body, got %s", want, body)
		}
	}
	// 供应商/单价这类字段不在契约里，不该出现在响应中
	for _, forbidden := range []string{"supplier", "provider", "price"} {
		if strings.Contains(body, forbidden) {
			t.Fatalf("leaked %q: %s", forbidden, body)
		}
	}
}

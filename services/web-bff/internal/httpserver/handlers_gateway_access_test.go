package httpserver

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// ADR-011：模型中心接入 Key 的 BFF 代理。断言四件事：
// GET 转发状态、PUT 透传请求体、DELETE 透传 204、viewer 被矩阵 403（纵深防御）。
// 「Key 明文不下发浏览器」由 workspace 侧保证（这里只断言响应原样透传，不补字段）。

func TestModelGatewayAccessGetForwardsStatus(t *testing.T) {
	var seenPath, seenMethod, seenAuth string
	workspace := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/authorize") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"role":"admin"}`)
			return
		}
		seenPath, seenMethod, seenAuth = r.URL.Path, r.Method, r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"configured":true,"keyHint":"****ab12","keyVersion":2,"updatedAt":"2026-11-30T07:00:00Z"}`)
	}))
	defer workspace.Close()
	production := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer production.Close()

	s := testServer(workspace, production)
	mux := http.NewServeMux()
	mux.HandleFunc(gatewayAccessPath, s.workspaceGatewayAccess)

	r := httptest.NewRequest(http.MethodGet, gatewayAccessPath, nil)
	r.Header.Set("X-Workspace-Id", "ws_dev")
	r.Header.Set("X-Actor-Id", "user_dev")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, r)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if seenMethod != http.MethodGet || seenPath != "/internal/v1/workspaces/ws_dev/model-gateway-access" {
		t.Errorf("upstream mismatch: %s %q", seenMethod, seenPath)
	}
	if seenAuth != "Bearer workspace-secret" {
		t.Errorf("workspace token not forwarded: %q", seenAuth)
	}
	if body := rec.Body.String(); !strings.Contains(body, `"keyHint":"****ab12"`) || !strings.Contains(body, `"keyVersion":2`) {
		t.Errorf("status not passed through: %s", body)
	}
	if strings.Contains(rec.Body.String(), "apiKey") {
		t.Errorf("代理不得补出 Key 明文字段: %s", rec.Body.String())
	}
}

func TestModelGatewayAccessPutForwardsBody(t *testing.T) {
	var seenBody, seenContentType string
	workspace := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/authorize") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"role":"admin"}`)
			return
		}
		raw, _ := io.ReadAll(r.Body)
		seenBody = string(raw)
		seenContentType = r.Header.Get("Content-Type")
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"configured":true,"keyHint":"****wxyz","keyVersion":1}`)
	}))
	defer workspace.Close()
	production := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer production.Close()

	s := testServer(workspace, production)
	mux := http.NewServeMux()
	mux.HandleFunc(gatewayAccessPath, s.workspaceGatewayAccess)

	r := httptest.NewRequest(http.MethodPut, gatewayAccessPath, strings.NewReader(`{"apiKey":"gw_live_wxyz"}`))
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Workspace-Id", "ws_dev")
	r.Header.Set("X-Actor-Id", "user_dev")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, r)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", rec.Code, rec.Body.String())
	}
	if seenBody != `{"apiKey":"gw_live_wxyz"}` || seenContentType != "application/json" {
		t.Errorf("body/content-type not forwarded: %q / %q", seenBody, seenContentType)
	}
}

func TestModelGatewayAccessDeletePasses204(t *testing.T) {
	workspace := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/authorize") {
			w.Header().Set("Content-Type", "application/json")
			_, _ = io.WriteString(w, `{"role":"owner"}`)
			return
		}
		if r.Method != http.MethodDelete {
			t.Errorf("upstream method = %s，应为 DELETE", r.Method)
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	defer workspace.Close()
	production := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer production.Close()

	s := testServer(workspace, production)
	mux := http.NewServeMux()
	mux.HandleFunc(gatewayAccessPath, s.workspaceGatewayAccess)

	r := httptest.NewRequest(http.MethodDelete, gatewayAccessPath, nil)
	r.Header.Set("X-Workspace-Id", "ws_dev")
	r.Header.Set("X-Actor-Id", "user_dev")
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, r)

	if rec.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d: %s", rec.Code, rec.Body.String())
	}
}

func TestModelGatewayAccessRejectsViewerWith403(t *testing.T) {
	workspace := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = io.WriteString(w, `{"role":"viewer"}`)
	}))
	defer workspace.Close()
	production := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {}))
	defer production.Close()

	s := testServer(workspace, production)
	mux := http.NewServeMux()
	mux.HandleFunc(gatewayAccessPath, s.workspaceGatewayAccess)

	for _, method := range []string{http.MethodGet, http.MethodPut, http.MethodDelete} {
		r := httptest.NewRequest(method, gatewayAccessPath, strings.NewReader(`{"apiKey":"x"}`))
		r.Header.Set("X-Workspace-Id", "ws_dev")
		r.Header.Set("X-Actor-Id", "user_viewer")
		rec := httptest.NewRecorder()
		mux.ServeHTTP(rec, r)
		if rec.Code != http.StatusForbidden {
			t.Errorf("%s: expected 403 for viewer, got %d", method, rec.Code)
		}
	}
}

package httpserver

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/shared/observability"
)

// Exercise the actual constructor, route registration and trusted-context transport
// together. Handler-only tests cannot detect a missing route or role injection.
func TestConfiguredRoutesForwardTrustedContext(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.Contains(r.URL.Path, "/authorize") {
			if r.Header.Get("Authorization") != "Bearer internal-test" {
				t.Error("authorization lookup lost internal credentials")
			}
			_, _ = io.WriteString(w, `{"role":"owner"}`)
			return
		}
		if r.URL.Path == "/ready" {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		body, err := io.ReadAll(r.Body)
		if err != nil {
			t.Error(err)
		}
		w.Header().Set("Content-Type", "application/json")
		if err := json.NewEncoder(w).Encode(map[string]string{
			"path": r.URL.EscapedPath(), "query": r.URL.RawQuery, "method": r.Method,
			"role": r.Header.Get(HeaderRole), "requestId": r.Header.Get(observability.HeaderRequestID),
			"workspace": r.Header.Get(HeaderWorkspace), "actor": r.Header.Get(HeaderActor),
			"auth": r.Header.Get("Authorization"), "body": string(body),
		}); err != nil {
			t.Error(err)
		}
	}))
	t.Cleanup(upstream.Close)
	s, err := New(Config{WorkspaceURL: upstream.URL, ProductionURL: upstream.URL, ExecutionURL: upstream.URL, AssetURL: upstream.URL,
		WorkspaceToken: "internal-test", ProductionToken: "internal-test", ExecutionToken: "internal-test", AssetToken: "internal-test", DevWorkspace: "ws_a", DevActor: "user_a"})
	if err != nil {
		t.Fatal(err)
	}
	handler := s.Routes()
	for _, tc := range []struct{ method, path, target string }{
		{"GET", "/api/v1/comic-projects/p/episodes/e/assets/prop%3A%E9%92%A5%E5%8C%99", "/internal/v1/comic-projects/p/episodes/e/assets/prop%3A%E9%92%A5%E5%8C%99"},
		{"POST", "/api/v1/generation-intents", "/internal/v1/generation-intents"},
		{"GET", "/api/v1/assets/a/content", "/internal/v1/assets/a/content"},
		{"GET", "/api/v1/tasks/job1", "/internal/v1/tasks/job1"},
		{"POST", "/api/v1/generate", "/v1/generate"},
		{"GET", "/api/v1/gateway-models", "/internal/v1/gateway-models"},
		{"GET", "/api/v1/audit/logs", "/internal/v1/audit/logs"},
		{"GET", "/api/v1/catalog/models", "/internal/v1/catalog/models"},
		{"GET", "/api/v1/rule-templates/t", "/internal/v1/rule-templates/t"},
		{"GET", "/api/v1/logical-models/m", "/internal/v1/logical-models/m"},
		{"GET", "/api/v1/workspace/credentials/c", "/internal/v1/workspaces/ws_a/credentials/c"},
		{"GET", "/api/v1/model-gateway-access", "/internal/v1/workspaces/ws_a/model-gateway-access"},
	} {
		t.Run(tc.path, func(t *testing.T) {
			req := httptest.NewRequest(tc.method, tc.path+"?page=2&filter=a%2Fb", strings.NewReader(`{"test":true}`))
			req.Header.Set(HeaderRole, "forged-admin")
			req = req.WithContext(observability.WithRequestID(req.Context(), "request-trace-1"))
			rec := httptest.NewRecorder()
			handler.ServeHTTP(rec, req)
			if rec.Code != http.StatusOK {
				t.Fatalf("status %d: %s", rec.Code, rec.Body.String())
			}
			var got map[string]string
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
				t.Fatal(err)
			}
			for key, expected := range map[string]string{"path": tc.target, "method": tc.method, "role": "owner", "requestId": "request-trace-1", "auth": "Bearer internal-test", "workspace": "ws_a", "actor": "user_a"} {
				if got[key] != expected {
					t.Errorf("%s=%q want %q", key, got[key], expected)
				}
			}
			if tc.path != "/api/v1/workspace/credentials/c" && tc.path != "/api/v1/model-gateway-access" && got["query"] != "page=2&filter=a%2Fb" {
				t.Errorf("query lost: %q", got["query"])
			}
			if tc.method == "POST" && got["body"] != `{"test":true}` {
				t.Errorf("body changed: %q", got["body"])
			}
			if !strings.Contains(rec.Header().Get("Cache-Control"), "no-store") {
				t.Error("response must not be cached")
			}
		})
	}
	for _, path := range []string{"/live", "/ready", "/api/v1/me"} {
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, httptest.NewRequest("GET", path, nil))
		if rec.Code != http.StatusNoContent && rec.Code != http.StatusOK {
			t.Fatalf("%s: %d %s", path, rec.Code, rec.Body.String())
		}
		if path == "/api/v1/me" && !strings.Contains(rec.Body.String(), `"role":"owner"`) {
			t.Fatalf("identity response lost role: %s", rec.Body.String())
		}
	}
}

func TestConstructorRejectsEachMissingCredential(t *testing.T) {
	for missing := 0; missing < 4; missing++ {
		tokens := []string{"a", "b", "c", "d"}
		tokens[missing] = ""
		if _, err := New(Config{WorkspaceToken: tokens[0], ProductionToken: tokens[1], AssetToken: tokens[2], ExecutionToken: tokens[3]}); err == nil {
			t.Errorf("missing token %d accepted", missing)
		}
	}
}

func TestMeDoesNotTrustClientRoleWhenAuthorizationFails(t *testing.T) {
	for _, code := range []int{http.StatusForbidden, http.StatusServiceUnavailable} {
		upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(code) }))
		s := newProxyServer(t, map[string]*httptest.Server{"workspace": upstream})
		req := httptest.NewRequest("GET", "/api/v1/me", nil)
		req.Header.Set(HeaderRole, "owner")
		req.Header.Set(HeaderWorkspace, "ws_other")
		req.Header.Set(HeaderActor, "other")
		rec := httptest.NewRecorder()
		s.Routes().ServeHTTP(rec, req)
		upstream.Close()
		if rec.Code != code {
			t.Fatalf("got %d want %d: %s", rec.Code, code, rec.Body.String())
		}
	}
}

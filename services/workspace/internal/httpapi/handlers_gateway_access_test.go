package httpapi

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"shotdesigner/services/workspace/internal/store"
)

func gatewayRequest(method, path, body string) *http.Request {
	var reader io.Reader
	if body != "" {
		reader = strings.NewReader(body)
	}
	r := httptest.NewRequest(method, path, reader)
	r.Header.Set("Authorization", "Bearer test-token")
	if body != "" {
		r.Header.Set("Content-Type", "application/json")
	}
	return r
}

func TestPutGatewayAccessStoresKeyAndReturnsHintOnly(t *testing.T) {
	fake := &fakeStore{}
	h := Handler{Store: fake, Token: "test-token"}.Routes()
	response := httptest.NewRecorder()
	h.ServeHTTP(response, gatewayRequest(http.MethodPut, "/internal/v1/workspaces/ws_dev/model-gateway-access", `{"apiKey":"gw_live_abcdef1234"}`))

	if response.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d: %s", response.Code, response.Body.String())
	}
	if fake.lastWorkspace != "ws_dev" || fake.lastGatewayKey != "gw_live_abcdef1234" {
		t.Fatalf("store call = workspace %q key %q", fake.lastWorkspace, fake.lastGatewayKey)
	}
	body := response.Body.String()
	if strings.Contains(body, "gw_live_abcdef1234") {
		t.Fatalf("response must not echo the key: %s", body)
	}
	if !strings.Contains(body, `"keyHint":"****1234"`) || !strings.Contains(body, `"configured":true`) {
		t.Fatalf("unexpected projection: %s", body)
	}
}

func TestPutGatewayAccessRejectsBlankKey(t *testing.T) {
	h := Handler{Store: &fakeStore{}, Token: "test-token"}.Routes()
	response := httptest.NewRecorder()
	h.ServeHTTP(response, gatewayRequest(http.MethodPut, "/internal/v1/workspaces/ws_dev/model-gateway-access", `{"apiKey":"  "}`))
	if response.Code != http.StatusBadRequest || !strings.Contains(response.Body.String(), "INVALID_BODY") {
		t.Fatalf("expected 400 INVALID_BODY, got %d: %s", response.Code, response.Body.String())
	}
}

func TestGatewayAccessStatusReportsNotConfigured(t *testing.T) {
	h := Handler{Store: &fakeStore{}, Token: "test-token"}.Routes()
	response := httptest.NewRecorder()
	h.ServeHTTP(response, gatewayRequest(http.MethodGet, "/internal/v1/workspaces/ws_dev/model-gateway-access", ""))
	if response.Code != http.StatusOK {
		t.Fatalf("expected 200, got %d", response.Code)
	}
	if !strings.Contains(response.Body.String(), `"configured":false`) {
		t.Fatalf("unexpected status body: %s", response.Body.String())
	}
}

func TestRevealGatewayKeyMapsMissingAndReturnsSecret(t *testing.T) {
	missing := &fakeStore{gatewayKeyErr: store.ErrGatewayAccessNotFound}
	h := Handler{Store: missing, Token: "test-token"}.Routes()
	response := httptest.NewRecorder()
	h.ServeHTTP(response, gatewayRequest(http.MethodGet, "/internal/v1/workspaces/ws_dev/model-gateway-access/reveal", ""))
	if response.Code != http.StatusNotFound || !strings.Contains(response.Body.String(), "NOT_CONFIGURED") {
		t.Fatalf("expected 404 NOT_CONFIGURED, got %d: %s", response.Code, response.Body.String())
	}

	configured := &fakeStore{gatewayKey: "gw_live_abcdef1234"}
	h = Handler{Store: configured, Token: "test-token"}.Routes()
	response = httptest.NewRecorder()
	h.ServeHTTP(response, gatewayRequest(http.MethodGet, "/internal/v1/workspaces/ws_dev/model-gateway-access/reveal", ""))
	if response.Code != http.StatusOK || !strings.Contains(response.Body.String(), `"apiKey":"gw_live_abcdef1234"`) {
		t.Fatalf("expected key, got %d: %s", response.Code, response.Body.String())
	}
}

func TestDeleteGatewayAccessReturns204(t *testing.T) {
	h := Handler{Store: &fakeStore{}, Token: "test-token"}.Routes()
	response := httptest.NewRecorder()
	h.ServeHTTP(response, gatewayRequest(http.MethodDelete, "/internal/v1/workspaces/ws_dev/model-gateway-access", ""))
	if response.Code != http.StatusNoContent {
		t.Fatalf("expected 204, got %d", response.Code)
	}
}

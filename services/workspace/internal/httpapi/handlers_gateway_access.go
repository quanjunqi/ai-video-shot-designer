package httpapi

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"

	"shotdesigner/services/workspace/internal/store"
)

// gatewayAccessInput 是写入模型中心 Key 的请求体。字段只有一个：
// 不接收 base_url / 渠道 / 模型范围——那些属于模型中心自己的配置。
type gatewayAccessInput struct {
	APIKey string `json:"apiKey"`
}

func (h Handler) gatewayAccessStatus(w http.ResponseWriter, r *http.Request) {
	if !h.authenticated(w, r) {
		return
	}
	status, err := h.Store.GatewayAccessStatusOf(r.Context(), r.PathValue("workspace_id"))
	if err != nil {
		writeError(w, 503, "GATEWAY_ACCESS_UNAVAILABLE", "model gateway access could not be loaded")
		return
	}
	writeJSON(w, 200, status)
}

func (h Handler) putGatewayAccess(w http.ResponseWriter, r *http.Request) {
	if !h.authenticated(w, r) {
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 64*1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input gatewayAccessInput
	if err := decoder.Decode(&input); err != nil {
		writeError(w, 400, "INVALID_BODY", "invalid model gateway JSON")
		return
	}
	if err := decoder.Decode(new(any)); !errors.Is(err, io.EOF) {
		writeError(w, 400, "INVALID_BODY", "request must contain exactly one JSON object")
		return
	}
	if strings.TrimSpace(input.APIKey) == "" {
		writeError(w, 400, "INVALID_BODY", "apiKey is required")
		return
	}
	status, err := h.Store.PutGatewayAccess(r.Context(), r.PathValue("workspace_id"), input.APIKey, "internal")
	if err != nil {
		// 加密 key 缺失（WORKSPACE_CRED_KEY 未注入）时 fail-closed，不静默落明文。
		writeError(w, 503, "GATEWAY_ACCESS_UNAVAILABLE", "model gateway key could not be stored (WORKSPACE_CRED_KEY must be set)")
		return
	}
	writeJSON(w, 200, status)
}

func (h Handler) deleteGatewayAccess(w http.ResponseWriter, r *http.Request) {
	if !h.authenticated(w, r) {
		return
	}
	if err := h.Store.DeleteGatewayAccess(r.Context(), r.PathValue("workspace_id")); err != nil {
		writeError(w, 503, "GATEWAY_ACCESS_UNAVAILABLE", "model gateway key could not be removed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// revealGatewayKey 只给内部服务（execution）取明文，用于调用模型中心。
// 返回体不含工作区名、角色等任何其它字段，减少误用面。
func (h Handler) revealGatewayKey(w http.ResponseWriter, r *http.Request) {
	if !h.authenticated(w, r) {
		return
	}
	key, err := h.Store.RevealGatewayKey(r.Context(), r.PathValue("workspace_id"))
	if errors.Is(err, store.ErrGatewayAccessNotFound) {
		writeError(w, 404, "NOT_CONFIGURED", "model gateway key is not configured")
		return
	}
	if err != nil {
		writeError(w, 503, "GATEWAY_ACCESS_UNAVAILABLE", "model gateway key could not be decrypted (WORKSPACE_CRED_KEY mismatch?)")
		return
	}
	writeJSON(w, 200, map[string]any{"apiKey": key})
}

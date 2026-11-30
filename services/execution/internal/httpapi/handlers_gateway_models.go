// EXPORTS: (Handler) gatewayModels
// A（Owner 2026-11-24 拍板）：应用可以在阶段上配置「用网关上的哪一个模型」。
// 本路由是这项配置的唯一数据源：向模型中心读「本工作区可用模型」清单。
//
// 边界（别把工作台变回模型中心）：
//   - 只返回 model_code / 显示名 / 能力 / 执行模式，不含供应商、渠道、单价、路由、参数；
//   - 不缓存、不落库、不写审计：它是一次只读查询；
//   - 读不到就如实 503/409，绝不退回本地目录假装有模型。
package httpapi

import (
	"errors"
	"net/http"

	"shotdesigner/services/execution/internal/creds"
	"shotdesigner/services/execution/internal/modelcenter"
)

func (h Handler) gatewayModels(w http.ResponseWriter, r *http.Request) {
	if !h.auth(w, r) {
		return
	}
	ws, _, ok := ctxOf(r)
	if !ok {
		writeError(w, http.StatusBadRequest, "INVALID_CONTEXT", "workspace and actor are required")
		return
	}
	if h.GatewayBaseURL == "" || h.Creds == nil {
		writeError(w, http.StatusServiceUnavailable, "GATEWAY_NOT_CONFIGURED", "model gateway is not configured")
		return
	}
	key, err := h.Creds.GatewayKey(r.Context(), ws)
	if err != nil {
		// 未接入不是故障：给出可操作的状态码，前端提示「先绑定模型中心访问 Key」。
		if errors.Is(err, creds.ErrGatewayKeyMissing) {
			writeError(w, http.StatusConflict, "GATEWAY_KEY_MISSING", "workspace has no model gateway key")
			return
		}
		writeError(w, http.StatusServiceUnavailable, "GATEWAY_KEY_UNAVAILABLE", "model gateway key unavailable")
		return
	}
	list, err := modelcenter.New(h.GatewayBaseURL, key, h.GatewayHTTP).ListModels(r.Context(), r.URL.Query().Get("capability"), 100)
	if err != nil {
		var apiErr *modelcenter.APIError
		if errors.As(err, &apiErr) {
			writeError(w, apiErr.Status, apiErr.Code, apiErr.Message)
			return
		}
		writeError(w, http.StatusServiceUnavailable, "GATEWAY_UNAVAILABLE", "model gateway unavailable")
		return
	}
	writeJSON(w, http.StatusOK, list)
}

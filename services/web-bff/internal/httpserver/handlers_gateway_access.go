// 模型中心接入（ADR-011）：工作区 → 模型中心的访问 Key。
//
// 为什么需要页面入口：Key 存在 workspace 库（AES-GCM 密文），没有它应用调不了网关，
// 而此前只能靠内部 curl 写入。这里只做三件事：查状态（configured / 末 4 位 / 版本）、
// 写入或轮换、移除 —— 浏览器永远拿不到明文，明文只在 execution 经内部接口解密使用。
package httpserver

import (
	"errors"
	"io"
	"net/http"
)

// workspaceGatewayAccess 转发 /api/v1/model-gateway-access 到
// workspace /internal/v1/workspaces/{ws}/model-gateway-access（GET 查 / PUT 写 / DELETE 删）。
// 权限：admin+（接入配置属全量配置档；viewer/member 前端隐藏 + 后端 403 纵深防御）。
func (s *server) workspaceGatewayAccess(w http.ResponseWriter, r *http.Request) {
	switch r.Method {
	case http.MethodGet, http.MethodPut, http.MethodDelete:
	default:
		writeError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	role, err := s.authorize(r)
	if err != nil {
		if errors.Is(err, errAuthorizationDenied) {
			writeError(w, http.StatusForbidden, "FORBIDDEN", "workspace authorization failed")
		} else {
			writeError(w, http.StatusServiceUnavailable, "UPSTREAM_UNAVAILABLE", "workspace authorization unavailable")
		}
		return
	}
	r = r.WithContext(withRole(r.Context(), role))

	upstreamPath := "/internal/v1/workspaces/" + s.devWorkspace + "/model-gateway-access"
	var body io.Reader
	if r.Method == http.MethodPut {
		body = r.Body
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, s.workspaceURL+upstreamPath, body)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "REQUEST_FAILED", "request failed")
		return
	}
	if r.Method == http.MethodPut {
		req.Header.Set("Content-Type", "application/json")
	}
	req.Header.Set("Authorization", "Bearer "+s.workspaceToken)
	req.Header.Set("X-Workspace-Id", s.devWorkspace)
	req.Header.Set("X-Actor-Id", s.devActor)
	resp, err := s.httpClient.Do(req)
	if err != nil {
		writeError(w, http.StatusServiceUnavailable, "UPSTREAM_UNAVAILABLE", "workspace service unavailable")
		return
	}
	defer func() { _ = resp.Body.Close() }()
	// 上游把「加密密钥没注入」这类部署错误放在 503 里，这里原样透传状态码，
	// 前端据此提示「服务端缺少 WORKSPACE_CRED_KEY」，而不是伪装成保存成功。
	copyHeaders(w.Header(), resp.Header)
	w.WriteHeader(resp.StatusCode)
	_, _ = io.Copy(w, resp.Body)
}

// gatewayAccessPath 是浏览器侧入口路径（与 server.go 的路由、authz 矩阵同值）。
const gatewayAccessPath = "/api/v1/model-gateway-access"

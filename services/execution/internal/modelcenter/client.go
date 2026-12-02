// Package modelcenter 是应用访问模型中心运行接口（/internal/ai/v1）的客户端。
//
// ADR-011 之后本仓库不再直连上游供应商，也不再自建模型目录：应用**不读取供应商、
// 渠道、参数与价格**（Owner 2026-11-24 明确：工作台不需要知道模型怎么接的）。
// 应用只按能力调用统一的内部接口，由模型中心把外部模型归一化。
//
// 2026-11-24 补充（Owner 拍板「A」）：应用可以**读网关的模型清单**，用于在阶段上
// 配置「用网关上的哪一个模型」（见 ListModels）。读到的仅限 model_code / 显示名 /
// 能力 / 执行模式——没有供应商、渠道、单价、路由，读它不会把工作台变回模型中心。
//
//	只做「显式请求 + 显式错误」：不重试、不自动降级、不缓存凭证；
//	访问凭证按工作区发放，Key 只存在于调用方内存中，永不进日志。
package modelcenter

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strconv"
	"strings"
	"time"

	"shotdesigner/shared/observability"
)

// BasePath 是模型中心运行接口的固定前缀（见 runtime-r1 / image-m2 契约）。
const BasePath = "/internal/ai/v1"

// 能力枚举（与契约 capability 字段一致）。
const (
	CapabilityChatText          = "chat.text"
	CapabilityImageTextToImage  = "image.text_to_image"
	CapabilityImageImageToImage = "image.image_to_image"
)

// 任务状态（image-m2 ImageTask.state）。
const (
	StateQueued     = "queued"
	StateProcessing = "processing"
	StateSucceeded  = "succeeded"
	StateFailed     = "failed"
	StateUnknown    = "unknown"
)

// ErrNotConfigured 表示客户端缺少 BaseURL 或 Key，调用被拒绝。
var ErrNotConfigured = errors.New("modelcenter: base url or key is not configured")

// Client 是并发安全的模型中心客户端（零状态变更，可直接复用）。
type Client struct {
	baseURL string
	key     string
	http    *http.Client
}

// New 构造客户端；httpClient 为 nil 时使用带超时的默认客户端。
func New(baseURL, key string, httpClient *http.Client) *Client {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 60 * time.Second}
	}
	return &Client{baseURL: strings.TrimRight(baseURL, "/"), key: key, http: httpClient}
}

// Configured 报告是否具备调用条件。
func (c *Client) Configured() bool {
	return c != nil && c.baseURL != "" && c.key != ""
}

// GatewayModel 是模型中心「本 Key 可用模型」清单里的一项（runtime-r1 Model，只取应用要用的字段）。
type GatewayModel struct {
	ModelCode       string `json:"model_code"`
	DisplayName     string `json:"display_name"`
	ContractVersion string `json:"contract_version,omitempty"`
	Capability      string `json:"capability"`
	ExecutionMode   string `json:"execution_mode,omitempty"`
}

// ModelList 是契约 ModelList。
type ModelList struct {
	Items      []GatewayModel `json:"items"`
	NextCursor *string        `json:"next_cursor"`
}

// ListModels 读取当前 Key 可用的模型清单（GET /internal/ai/v1/models）。
//
// 用途只有一件：给阶段配置「用网关上的哪一个模型」。capability 为空表示不筛。
// 契约上这是只读列表，返回不代表供应商兼容性已验证——所以前端只把它当选项，不展示能力承诺。
func (c *Client) ListModels(ctx context.Context, capability string, limit int) (ModelList, error) {
	var out ModelList
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	q := url.Values{}
	if capability != "" {
		q.Set("capability", capability)
	}
	if limit <= 0 || limit > 100 {
		limit = 100
	}
	q.Set("limit", strconv.Itoa(limit))
	path := BasePath + "/models?" + q.Encode()
	if err := c.doJSON(ctx, http.MethodGet, path, nil, &out); err != nil {
		return out, err
	}
	return out, nil
}

// ImageInput 是图片输入（契约 ImageInput）。宽高必须成对，resolution 与 aspect_ratio 绑定。
type ImageInput struct {
	Prompt           string   `json:"prompt"`
	Width            *int     `json:"width,omitempty"`
	Height           *int     `json:"height,omitempty"`
	AspectRatio      string   `json:"aspect_ratio,omitempty"`
	Resolution       string   `json:"resolution,omitempty"`
	Quality          string   `json:"quality,omitempty"`
	ReferenceFileIDs []string `json:"reference_file_ids,omitempty"`
	SourceFileID     string   `json:"source_file_id,omitempty"`
	MaskFileID       string   `json:"mask_file_id,omitempty"`
}

// ImageFile 是产物文件元信息（契约 ImageFile）。
type ImageFile struct {
	FileID    string `json:"file_id"`
	Width     int    `json:"width"`
	Height    int    `json:"height"`
	Bytes     int64  `json:"bytes"`
	Mime      string `json:"mime,omitempty"`
	ExpiresAt string `json:"expires_at,omitempty"`
}

// ImageTask 是图片任务视图（契约 ImageTask）。
type ImageTask struct {
	TaskID            string      `json:"task_id"`
	RequestID         string      `json:"request_id,omitempty"`
	ModelCode         string      `json:"model_code,omitempty"`
	ConfigID          string      `json:"config_id"`
	State             string      `json:"state"`
	Phase             string      `json:"phase,omitempty"`
	ErrorCode         *string     `json:"error_code"`
	CreatedAt         string      `json:"created_at,omitempty"`
	StartedAt         *string     `json:"started_at,omitempty"`
	FinishedAt        *string     `json:"finished_at,omitempty"`
	ContentAvailable  bool        `json:"content_available,omitempty"`
	BodyAvailability  string      `json:"body_availability,omitempty"`
	Operation         string      `json:"operation,omitempty"`
	Files             []ImageFile `json:"files,omitempty"`
	ParentTaskID      string      `json:"parent_task_id,omitempty"`
	DeliveryRecovered string      `json:"delivery_recovered_at,omitempty"`
}

// Terminal 报告任务是否已进入终态（unknown 不算终态：仍需核实原任务）。
func (t ImageTask) Terminal() bool {
	return t.State == StateSucceeded || t.State == StateFailed
}

// ErrorDetail 是契约错误明细。
type ErrorDetail struct {
	Code               string `json:"code"`
	Message            string `json:"message"`
	Retryable          bool   `json:"retryable"`
	RetryAfterMS       *int   `json:"retry_after_ms"`
	ExecutionUncertain bool   `json:"execution_uncertain"`
}

// APIError 是模型中心返回的显式错误。
//
// 语义边界：Retryable 只表示「上游建议可重试」，不代表可以静默重发生成；
// ExecutionUncertain=true 时必须核实原任务，禁止重新提交。
type APIError struct {
	Status int
	ErrorDetail
	RequestID string
}

func (e *APIError) Error() string {
	return fmt.Sprintf("modelcenter: %d %s: %s", e.Status, e.Code, e.Message)
}

// CreateImageTask 提交图片生成/编辑任务，返回已受理的任务视图（HTTP 202）。
//
// 调用方必须在持久化受理记录后再对外返回成功——模型中心的 task_id 是唯一
// 可回查依据，丢它就等于丢失任务。
//
// idempotencyKey 必须是同一业务任务稳定不变的值（本仓库用执行 Job 的 ID）：
// 模型中心按 Key + 请求指纹去重，重试同一 Job 会拿回同一个 task_id，不会二次计费。
func (c *Client) CreateImageTask(ctx context.Context, modelCode, operation string, input ImageInput, idempotencyKey string) (ImageTask, error) {
	var out ImageTask
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if operation != "generate" && operation != "edit" {
		return out, fmt.Errorf("modelcenter: unsupported image operation %q", operation)
	}
	if strings.TrimSpace(idempotencyKey) == "" {
		return out, errors.New("modelcenter: idempotency key is required")
	}
	payload := struct {
		ModelCode string     `json:"model_code"`
		Operation string     `json:"operation"`
		Input     ImageInput `json:"input"`
	}{ModelCode: modelCode, Operation: operation, Input: input}
	if err := c.doJSONWithIdempotency(ctx, http.MethodPost, BasePath+"/images", payload, &out, idempotencyKey); err != nil {
		return ImageTask{}, err
	}
	return out, nil
}

// GetTask 按 task_id 查询图片任务（只读，不触发任何上游动作）。
func (c *Client) GetTask(ctx context.Context, taskID string) (ImageTask, error) {
	var out ImageTask
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if strings.TrimSpace(taskID) == "" {
		return out, errors.New("modelcenter: task id is required")
	}
	if err := c.doJSON(ctx, http.MethodGet, BasePath+"/tasks/"+url.PathEscape(taskID), nil, &out); err != nil {
		return ImageTask{}, err
	}
	return out, nil
}

// CancelTask 请求取消；返回模型中心给出的实际取消结果（可能 unsupported）。
func (c *Client) CancelTask(ctx context.Context, taskID string) (ImageTask, error) {
	var out ImageTask
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if strings.TrimSpace(taskID) == "" {
		return out, errors.New("modelcenter: task id is required")
	}
	if err := c.doJSON(ctx, http.MethodPost, BasePath+"/tasks/"+url.PathEscape(taskID)+"/cancel", nil, &out); err != nil {
		return ImageTask{}, err
	}
	return out, nil
}

// RecoverDelivery 请模型中心**重读上游结果并重新落盘**，不重新生成、不二次计费。
//
// 只对「上游已出图、网关交付失败」的任务有效（failed + phase=delivery）。
// 返回恢复后的任务视图；不可恢复时模型中心给 409 DELIVERY_RECOVERY_UNAVAILABLE。
func (c *Client) RecoverDelivery(ctx context.Context, taskID string) (ImageTask, error) {
	var out ImageTask
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if strings.TrimSpace(taskID) == "" {
		return out, errors.New("modelcenter: task id is required")
	}
	if err := c.doJSON(ctx, http.MethodPost, BasePath+"/tasks/"+url.PathEscape(taskID)+"/delivery-recovery", nil, &out); err != nil {
		return ImageTask{}, err
	}
	return out, nil
}

// VideoInput 是视频输入（契约 VideoInput）。与图片不同：只接受**公网**参考图/音频
// 地址（上游 ComfyUI 自己来拉），不接受 file_id、宽高、蒙版。
type VideoInput struct {
	Prompt             string   `json:"prompt"`
	Duration           int      `json:"duration,omitempty"`
	Resolution         string   `json:"resolution,omitempty"`
	ReferenceImageURLs []string `json:"reference_image_urls,omitempty"`
	ReferenceAudioURLs []string `json:"reference_audio_urls,omitempty"`
	Seed               int64    `json:"seed,omitempty"`
}

// CreateVideoTask 提交视频任务（POST /internal/ai/v1/videos，HTTP 202）。
//
// 与图片同一套幂等语义：idempotencyKey 用执行 Job 的 ID，重试同一 Job 只会拿回同一任务。
func (c *Client) CreateVideoTask(ctx context.Context, modelCode string, input VideoInput, idempotencyKey string) (ImageTask, error) {
	var out ImageTask
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if strings.TrimSpace(modelCode) == "" {
		return out, errors.New("modelcenter: model code is required")
	}
	if strings.TrimSpace(input.Prompt) == "" {
		return out, errors.New("modelcenter: prompt is required")
	}
	if len(input.ReferenceImageURLs) == 0 {
		return out, errors.New("modelcenter: at least one reference image url is required")
	}
	if strings.TrimSpace(idempotencyKey) == "" {
		return out, errors.New("modelcenter: idempotency key is required")
	}
	payload := struct {
		ModelCode string     `json:"model_code"`
		Operation string     `json:"operation"`
		Input     VideoInput `json:"input"`
	}{ModelCode: modelCode, Operation: "generate", Input: input}
	if err := c.doJSONWithIdempotency(ctx, http.MethodPost, BasePath+"/videos", payload, &out, idempotencyKey); err != nil {
		return ImageTask{}, err
	}
	return out, nil
}

// GetFileMeta 读取产物元信息（宽高、体积、过期时间）。
func (c *Client) GetFileMeta(ctx context.Context, fileID string) (ImageFile, error) {
	var out ImageFile
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if strings.TrimSpace(fileID) == "" {
		return out, errors.New("modelcenter: file id is required")
	}
	if err := c.doJSON(ctx, http.MethodGet, BasePath+"/files/"+url.PathEscape(fileID), nil, &out); err != nil {
		return ImageFile{}, err
	}
	return out, nil
}

// OpenFile 打开产物下载流。调用方负责关闭 Body。
// 失败时返回 APIError（403 表示无权限或已过期，不能当成空文件处理）。
func (c *Client) OpenFile(ctx context.Context, fileID string) (io.ReadCloser, http.Header, error) {
	if !c.Configured() {
		return nil, nil, ErrNotConfigured
	}
	if strings.TrimSpace(fileID) == "" {
		return nil, nil, errors.New("modelcenter: file id is required")
	}
	resp, err := c.send(ctx, http.MethodGet, BasePath+"/files/"+url.PathEscape(fileID)+"/download", nil)
	if err != nil {
		return nil, nil, err
	}
	if resp.StatusCode != http.StatusOK {
		defer resp.Body.Close()
		return nil, nil, decodeAPIError(resp)
	}
	return resp.Body, resp.Header, nil
}

// UploadFile 把一张参考图/原图上传为模型中心私有文件（multipart：model_code + file）。
//
// 为什么要这一步：图片请求里的 reference_file_ids / source_file_id / mask_file_id 要的是
// **模型中心自己的文件 id**，与本地 asset 的文件 id 不是一套。没有这层搬运，文生图能跑，
// 但图生图、参考生成、基于结果继续编辑全断。
//
// 返回 ImageFile（至少含 file_id）；过期时间由模型中心决定，调用方不要长期缓存。
func (c *Client) UploadFile(ctx context.Context, modelCode, filename string, content []byte, contentType string) (ImageFile, error) {
	var out ImageFile
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	if strings.TrimSpace(modelCode) == "" {
		return out, errors.New("modelcenter: model code is required")
	}
	if len(content) == 0 {
		return out, errors.New("modelcenter: empty file content")
	}
	if strings.TrimSpace(filename) == "" {
		filename = "reference"
	}
	if contentType == "" {
		contentType = http.DetectContentType(content)
	}

	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	if err := mw.WriteField("model_code", modelCode); err != nil {
		return out, fmt.Errorf("modelcenter: encode multipart field: %w", err)
	}
	h := make(textproto.MIMEHeader)
	h.Set("Content-Disposition", fmt.Sprintf(`form-data; name="file"; filename="%s"`, filename))
	h.Set("Content-Type", contentType)
	part, err := mw.CreatePart(h)
	if err != nil {
		return out, fmt.Errorf("modelcenter: create multipart part: %w", err)
	}
	if _, err := part.Write(content); err != nil {
		return out, fmt.Errorf("modelcenter: write multipart part: %w", err)
	}
	if err := mw.Close(); err != nil {
		return out, fmt.Errorf("modelcenter: close multipart body: %w", err)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+BasePath+"/files", &buf)
	if err != nil {
		return out, fmt.Errorf("modelcenter: build upload request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	req.Header.Set("Accept", "application/json")
	if rid := observability.RequestIDFrom(ctx); rid != "" {
		req.Header.Set(observability.HeaderRequestID, rid)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return out, fmt.Errorf("modelcenter: upload file: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return out, decodeAPIError(resp)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&out); err != nil {
		return out, fmt.Errorf("modelcenter: decode upload response: %w", err)
	}
	if out.FileID == "" {
		return out, errors.New("modelcenter: upload response missing file_id")
	}
	return out, nil
}

// doJSON 执行请求并把 2xx 的 JSON 响应解码到 out。
func (c *Client) doJSON(ctx context.Context, method, path string, payload any, out any) error {
	resp, err := c.send(ctx, method, path, payload)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return decodeAPIError(resp)
	}
	if out == nil || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	dec := json.NewDecoder(io.LimitReader(resp.Body, 8<<20))
	if err := dec.Decode(out); err != nil {
		return fmt.Errorf("modelcenter: decode %s %s: %w", method, path, err)
	}
	return nil
}

func (c *Client) send(ctx context.Context, method, path string, payload any) (*http.Response, error) {
	return c.sendWithIdempotency(ctx, method, path, payload, "")
}

// doJSONWithIdempotency 在 doJSON 基础上附带 Idempotency-Key（模型中心图片提交必填）。
func (c *Client) doJSONWithIdempotency(ctx context.Context, method, path string, payload any, out any, idempotencyKey string) error {
	resp, err := c.sendWithIdempotency(ctx, method, path, payload, idempotencyKey)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return decodeAPIError(resp)
	}
	if out == nil || resp.StatusCode == http.StatusNoContent {
		return nil
	}
	dec := json.NewDecoder(io.LimitReader(resp.Body, 8<<20))
	if err := dec.Decode(out); err != nil {
		return fmt.Errorf("modelcenter: decode %s %s: %w", method, path, err)
	}
	return nil
}

func (c *Client) sendWithIdempotency(ctx context.Context, method, path string, payload any, idempotencyKey string) (*http.Response, error) {
	var body io.Reader
	if payload != nil {
		raw, err := json.Marshal(payload)
		if err != nil {
			return nil, fmt.Errorf("modelcenter: encode payload: %w", err)
		}
		body = bytes.NewReader(raw)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.baseURL+path, body)
	if err != nil {
		return nil, fmt.Errorf("modelcenter: build request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	req.Header.Set("Accept", "application/json")
	if payload != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if rid := observability.RequestIDFrom(ctx); rid != "" {
		req.Header.Set(observability.HeaderRequestID, rid)
	}
	if idempotencyKey != "" {
		req.Header.Set("Idempotency-Key", idempotencyKey)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("modelcenter: %s %s: %w", method, path, err)
	}
	return resp, nil
}

// decodeAPIError 把非 2xx 响应转成 APIError；非 JSON 响应保留状态码与原文明度。
func decodeAPIError(resp *http.Response) error {
	var env struct {
		RequestID string       `json:"request_id"`
		Error     *ErrorDetail `json:"error"`
	}
	raw, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if len(raw) > 0 && json.Unmarshal(raw, &env) == nil && env.Error != nil && env.Error.Code != "" {
		return &APIError{Status: resp.StatusCode, ErrorDetail: *env.Error, RequestID: env.RequestID}
	}
	snippet := strings.TrimSpace(string(raw))
	if len(snippet) > 200 {
		snippet = snippet[:200] + "…"
	}
	return &APIError{
		Status:      resp.StatusCode,
		ErrorDetail: ErrorDetail{Code: "HTTP_" + strconv.Itoa(resp.StatusCode), Message: snippet},
		RequestID:   resp.Header.Get(observability.HeaderRequestID),
	}
}

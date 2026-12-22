// 本文件是 execution 的 modelcenter 执行分支（ADR-011 P1-c）：图片任务不再经自建网关
// （目录 → 渠道凭据 → 协议模板 → 引擎），而是直接调模型中心的统一内部接口。
//
// 流程（每一步都对应一个「丢了就得重发、重发就要重复计费」的坑）：
//
//	取工作区 Key → 参考图上传成模型中心私有文件（拿 file_id）→ 提交（202）→
//	立刻记 gateway_task_id → 轮询（unknown 不判终态）→ 下载 → 转存 asset → 终态
//
// 边界：
//   - 只处理 kind=image。其它 kind（interpret/split/video/audio）在开关打开时仍走 legacy，
//     每条都会打日志说明「未迁移」，不做静默换路径。
//   - Job终态与gateway_audit_logs由modelcenter审计store在同一事务同步，不伪造上游用量成本。
//   - 不预扣预算、不熔断：预算与熔断是网关的供给治理，模型中心自己负责额度。
//   - 提交结果未知时**不重发**，直接落失败并保留已记录的文件 id，交人工核实。
package worker

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/modelcenter"
	"strings"
	"time"
)

// mcUploadImages 把参考图/原图/蒙版上传成模型中心文件。返回的顺序与输入一致。
// modelCode 与提交时用的是同一个：模型中心按模型校验上传权限，两边不一致会被拒。
func mcUploadImages(ctx context.Context, mc ModelCenterOptions, client *modelcenter.Client, runtime map[string]interface{}, modelCode string) (sourceID, maskID string, refIDs []string, err error) {
	refs := mcURLList(runtime, "reference_images")
	for i, u := range refs {
		id, upErr := mcUploadOne(ctx, mc, client, u, fmt.Sprintf("reference-%d", i+1), modelCode)
		if upErr != nil {
			return "", "", nil, fmt.Errorf("reference[%d]: %w", i, upErr)
		}
		refIDs = append(refIDs, id)
	}
	if u, ok := runtime["source_image"].(string); ok && strings.TrimSpace(u) != "" {
		sourceID, err = mcUploadOne(ctx, mc, client, u, "source", modelCode)
		if err != nil {
			return "", "", nil, fmt.Errorf("source_image: %w", err)
		}
	}
	if u, ok := runtime["mask_image"].(string); ok && strings.TrimSpace(u) != "" {
		maskID, err = mcUploadOne(ctx, mc, client, u, "mask", modelCode)
		if err != nil {
			return "", "", nil, fmt.Errorf("mask_image: %w", err)
		}
	}
	return sourceID, maskID, refIDs, nil
}

func mcUploadOne(ctx context.Context, mc ModelCenterOptions, client *modelcenter.Client, rawURL, name, modelCode string) (string, error) {
	content, contentType, err := mcFetchImage(ctx, mc.Downloader, rawURL, mc.MaxImageBytes(), mc.PublicBaseURL, mc.InternalBaseURL)
	if err != nil {
		return "", err
	}
	f, err := client.UploadFile(ctx, modelCode, name, content, contentType)
	if err != nil {
		return "", err
	}
	return f.FileID, nil
}

// mcModelCode 决定这次用网关上的哪个图片模型。
// 任务 runtime 里的 model_code 优先（阶段上选的就是它）；没有才退回部署配置。
// 两者都空 ⇒ 明确失败，绝不猜一个模型去花钱。
func mcModelCode(mc ModelCenterOptions, runtime map[string]interface{}) (string, error) {
	if v, ok := runtime["model_code"].(string); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v), nil
	}
	if code := strings.TrimSpace(mc.ImageModelCode); code != "" {
		return code, nil
	}
	return "", errors.New("modelcenter: image model code is not configured (job runtime has no model_code)")
}

// MaxImageBytes 是参考图上限（测试与调用方共用同一口径）。
func (o ModelCenterOptions) MaxImageBytes() int64 { return mcMaxReferenceByte }

// mcFetchImage 读取参考图：支持 http(s) 与 data: URL；相对路径按应用根地址补齐。
// http(s) 走带 SSRF 防护的 Downloader（URL 由用户提供）。
func mcFetchImage(ctx context.Context, dl *http.Client, raw string, max int64, publicBase, internalBase string) ([]byte, string, error) {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return nil, "", errors.New("empty image url")
	}
	if strings.HasPrefix(raw, "data:") {
		return decodeDataURL(raw, max)
	}
	u := raw
	if !strings.Contains(u, "://") {
		if strings.TrimSpace(publicBase) == "" {
			return nil, "", fmt.Errorf("relative image url %q needs APP_PUBLIC_BASE_URL", raw)
		}
		u = strings.TrimRight(publicBase, "/") + "/" + strings.TrimLeft(raw, "/")
	}
	// 容器化部署后「http://localhost:4300」在容器里指的是自己，拉不到资产。
	// 把对外地址前缀换成内网地址（web-bff / asset 的服务名），对外地址保持不变。
	u = rewriteInternalBase(u, publicBase, internalBase)
	parsed, err := url.Parse(u)
	if err != nil {
		return nil, "", fmt.Errorf("parse image url: %w", err)
	}
	if parsed.Scheme != "http" && parsed.Scheme != "https" {
		return nil, "", fmt.Errorf("image url must be http(s) or data:, got %q", parsed.Scheme)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := dl.Do(req)
	if err != nil {
		return nil, "", fmt.Errorf("fetch image: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 400 {
		msg, _ := io.ReadAll(io.LimitReader(resp.Body, 200))
		return nil, "", fmt.Errorf("fetch image: upstream %d: %s", resp.StatusCode, strings.TrimSpace(string(msg)))
	}
	buf, err := io.ReadAll(io.LimitReader(resp.Body, max+1))
	if err != nil {
		return nil, "", fmt.Errorf("read image: %w", err)
	}
	if int64(len(buf)) > max {
		return nil, "", fmt.Errorf("image exceeds %d bytes", max)
	}
	ct := resp.Header.Get("Content-Type")
	if ct == "" {
		ct = http.DetectContentType(buf)
	}
	if len(buf) == 0 {
		return nil, "", errors.New("empty image body")
	}
	return buf, ct, nil
}

// rewriteInternalBase 把「对外地址前缀」换成「容器内可达前缀」。
// 只在两者都非空、且 URL 确实以对外前缀开头时改写；其余一律原样返回。
func rewriteInternalBase(raw, publicBase, internalBase string) string {
	publicBase = strings.TrimRight(strings.TrimSpace(publicBase), "/")
	internalBase = strings.TrimRight(strings.TrimSpace(internalBase), "/")
	if publicBase == "" || internalBase == "" || publicBase == internalBase {
		return raw
	}
	if raw == publicBase {
		return internalBase
	}
	if strings.HasPrefix(raw, publicBase+"/") {
		return internalBase + raw[len(publicBase):]
	}
	return raw
}

// decodeDataURL 只接受 base64 的 data URL（前端 canvas 截图多是这种形态）。
func decodeDataURL(raw string, max int64) ([]byte, string, error) {
	comma := strings.IndexByte(raw, ',')
	if comma < 0 {
		return nil, "", errors.New("malformed data url")
	}
	meta := raw[len("data:"):comma]
	if !strings.Contains(meta, ";base64") {
		return nil, "", errors.New("data url must be base64 encoded")
	}
	ct := strings.TrimSuffix(meta, ";base64")
	if ct == "" {
		ct = "application/octet-stream"
	}
	// 先按 base64 长度粗判上限，避免把超大 data URL 整个解码进内存。
	if int64(len(raw)-comma-1)/4*3 > max {
		return nil, "", fmt.Errorf("data url exceeds %d bytes", max)
	}
	buf, err := base64.StdEncoding.DecodeString(raw[comma+1:])
	if err != nil {
		return nil, "", fmt.Errorf("decode data url: %w", err)
	}
	if int64(len(buf)) > max {
		return nil, "", fmt.Errorf("image exceeds %d bytes", max)
	}
	return buf, ct, nil
}

// mcImageInput 只透传调用方真实给过的参数，不补默认值（平台默认由模型中心决定）。
func mcImageInput(runtime map[string]interface{}, prompt string, refIDs []string, sourceID, maskID string) modelcenter.ImageInput {
	in := modelcenter.ImageInput{Prompt: prompt}
	if v, ok := runtime["aspect_ratio"].(string); ok {
		in.AspectRatio = strings.TrimSpace(v)
	}
	if v, ok := runtime["resolution"].(string); ok {
		in.Resolution = strings.TrimSpace(v)
	}
	if v, ok := runtime["quality"].(string); ok {
		in.Quality = strings.TrimSpace(v)
	}
	// 宽高必须成对出现；只来一个就当没写，避免发出「半对」参数。
	if w, wok := mcInt(runtime["width"]); wok {
		if h, hok := mcInt(runtime["height"]); hok && w > 0 && h > 0 {
			in.Width = &w
			in.Height = &h
		}
	}
	if len(refIDs) > 0 {
		in.ReferenceFileIDs = refIDs
	}
	in.SourceFileID = sourceID
	in.MaskFileID = maskID
	return in
}

func mcInt(v interface{}) (int, bool) {
	switch n := v.(type) {
	case float64:
		if n == float64(int(n)) {
			return int(n), true
		}
	case int:
		return n, true
	case json.Number:
		if i, err := n.Int64(); err == nil {
			return int(i), true
		}
	}
	return 0, false
}

// mcURLList 读 runtime 里的图片列表（兼容 [{url:...}] 与 ["url"] 两种写法）。
func mcURLList(runtime map[string]interface{}, key string) []string {
	v, ok := runtime[key].([]interface{})
	if !ok {
		return nil
	}
	var out []string
	for _, item := range v {
		switch it := item.(type) {
		case string:
			if strings.TrimSpace(it) != "" {
				out = append(out, it)
			}
		case map[string]interface{}:
			if u, ok := it["url"].(string); ok && strings.TrimSpace(u) != "" {
				out = append(out, u)
			}
		}
	}
	return out
}

func mcDownloadFile(ctx context.Context, client *modelcenter.Client, fileID string) ([]byte, string, error) {
	body, header, err := client.OpenFile(ctx, fileID)
	if err != nil {
		return nil, "", err
	}
	defer body.Close()
	buf, err := io.ReadAll(io.LimitReader(body, mcMaxResultBytes+1))
	if err != nil {
		return nil, "", err
	}
	if int64(len(buf)) > mcMaxResultBytes {
		return nil, "", fmt.Errorf("file exceeds %d bytes", mcMaxResultBytes)
	}
	if len(buf) == 0 {
		return nil, "", errors.New("empty file body")
	}
	ct := ""
	if header != nil {
		ct = header.Get("Content-Type")
	}
	if ct == "" {
		ct = http.DetectContentType(buf)
	}
	return buf, ct, nil
}

// mcPublicURL 把转存的资产变成浏览器可直接加载的绝对地址。
// 走 BFF 的 /api/v1/assets/{id}/content 代理（asset 内部地址对浏览器不可达）。
func mcPublicURL(publicBase, assetID string) (string, error) {
	base := strings.TrimRight(strings.TrimSpace(publicBase), "/")
	if base == "" {
		return "", errors.New("APP_PUBLIC_BASE_URL is not configured")
	}
	if strings.TrimSpace(assetID) == "" {
		return "", errors.New("empty asset id")
	}
	return base + "/api/v1/assets/" + url.PathEscape(assetID) + "/content", nil
}

func nonEmpty(vals ...string) []string {
	var out []string
	for _, v := range vals {
		if strings.TrimSpace(v) != "" {
			out = append(out, v)
		}
	}
	return out
}

// mcFail 落终态失败。ctx 可能已超时/取消，因此终态写入用脱离取消的短超时上下文。
func mcFail(ctx context.Context, s mcStore, j job.Job, msg string) {
	Logger.Warn("modelcenter: job failed", "job_id", j.ID, "reason", msg)
	wctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), mcWriteTimeout)
	defer cancel()
	if err := s.Complete(wctx, j.ID, false, nil, msg); err != nil {
		Logger.Warn("modelcenter: write terminal failure failed", "job_id", j.ID, slog.Any("err", err))
	}
}

// mcResultRecoverLimit：已提交任务读不到上游结果时，请网关续查的次数上限。
// 每次续查都会把网关任务重新排队轮询，属于免费操作；超过上限就如实报错、交人工。
const mcResultRecoverLimit = 3

// submitIdempotencyKey 首次提交用 Job ID；只有「确定没提交成功」的重试才换
// 带 attempt 后缀的键，避免拿回网关里那条已经终态失败的任务。
func submitIdempotencyKey(j job.Job) string {
	if j.Attempt <= 1 {
		return j.ID
	}
	return fmt.Sprintf("%s-r%d", j.ID, j.Attempt)
}

// mcRetry 用于**提交之前**的瞬态失败：这时一定没提交，重试不会重复计费。
func mcRetry(ctx context.Context, s mcStore, j job.Job, msg string) {
	cfg := job.DefaultRetryConfig()
	backoff := cfg.Backoff(j.Attempt, nil)
	mcRetryAfter(ctx, s, j, msg, backoff)
}

// mcRetryAfter 与 mcRetry 相同，但由调用方指定等待时长。
func mcRetryAfter(ctx context.Context, s mcStore, j job.Job, msg string, backoff time.Duration) {
	retried, err := s.FailOrRetry(ctx, j.ID, msg, backoff.Seconds())
	if err != nil {
		mcFail(ctx, s, j, msg)
		return
	}
	if retried {
		Logger.Warn("modelcenter: retry later (submit not attempted)", "job_id", j.ID, "attempt", j.Attempt, "wait", backoff.String(), "reason", msg)
		return
	}
	// 重试耗尽：FailOrRetry 已把任务转入死信，这里不再重复写终态。
	Logger.Warn("modelcenter: retries exhausted, dead-lettered", "job_id", j.ID, "reason", msg)
}

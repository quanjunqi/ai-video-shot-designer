package modelcenter

import (
	"context"
	"errors"
	"net/http"
	"strings"
)

// VideoInput 是视频输入（契约 VideoInput）。与图片不同：只接受**公网**参考图/音频
// 地址（上游 ComfyUI 自己来拉），不接受 file_id、宽高、蒙版。
type VideoInput struct {
	FirstFrameURL      string   `json:"first_frame_url,omitempty"`
	LastFrameURL       string   `json:"last_frame_url,omitempty"`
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
	if err := validateVideoFrameInput(input); err != nil {
		return out, err
	}
	if len(input.ReferenceImageURLs) == 0 && input.FirstFrameURL == "" {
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

func validateVideoFrameInput(i VideoInput) error {
	if i.FirstFrameURL == "" && i.LastFrameURL == "" {
		return nil
	}
	if i.FirstFrameURL == "" || i.LastFrameURL == "" || len(i.ReferenceImageURLs) > 0 || len(i.ReferenceAudioURLs) > 0 {
		return errors.New("modelcenter: both frames required, cannot mix reference arrays")
	}
	return nil
}

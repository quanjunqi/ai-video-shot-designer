package worker

import (
	"errors"
	"strings"
)

// mcVideoImageSources keeps named endpoints separate from generic references.
// The ordered result is only used for OSS publication, never as ref_image_N.
func mcVideoImageSources(runtime map[string]interface{}) ([]string, bool, error) {
	first, hasFirst := runtime["first_frame_url"]
	last, hasLast := runtime["last_frame_url"]
	if hasFirst || hasLast {
		a, okA := first.(string)
		b, okB := last.(string)
		if !okA || !okB || strings.TrimSpace(a) == "" || strings.TrimSpace(b) == "" {
			return nil, true, errors.New("首帧和尾帧地址必须同时提供")
		}
		if raw, ok := runtime["reference_image_urls"]; ok && raw != nil {
			return nil, true, errors.New("显式首尾帧不能混用普通参考图")
		}
		if raw, ok := runtime["reference_audio_urls"]; ok && raw != nil {
			return nil, true, errors.New("当前首尾帧工作流不支持参考音频")
		}
		return []string{strings.TrimSpace(a), strings.TrimSpace(b)}, true, nil
	}
	refs := mcURLList(runtime, "reference_image_urls")
	if len(refs) == 0 {
		return nil, false, errors.New("视频任务需要普通参考图或显式首尾帧")
	}
	return refs, false, nil
}

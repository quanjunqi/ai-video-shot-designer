// execution 的 modelcenter **视频**分支。
//
// 与图片分支的区别（来自模型中心视频契约，不是选择）：
//   - 参考图/音频只接受**公网** HTTP(S) 地址：AutoDL 上的 ComfyUI 自己去拉图，
//     本地/内网地址它取不到，所以这里在提交前就拦下来并说清楚，不让上游白花钱。
//   - 没有参考文件上传、没有蒙版/宽高/张数；单一 mp4/webm 输出。
//   - 轮询与交付复用图片分支的 mcAwaitResult（交付时落成视频资产）。
package worker

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/url"
	"strings"

	"shotdesigner/services/execution/internal/job"
	"shotdesigner/services/execution/internal/modelcenter"
)

// executeVideoViaModelCenter 执行一个视频任务；所有失败路径自己落终态，不回到 legacy。
func executeVideoViaModelCenter(ctx context.Context, s mcStore, mc ModelCenterOptions, j job.Job) {
	if strings.TrimSpace(j.WorkspaceID) == "" {
		mcFail(ctx, s, j, "modelcenter: job has no workspace_id")
		return
	}
	var payload jobPayload
	if len(j.IntentPayload) > 0 && string(j.IntentPayload) != "null" {
		if err := json.Unmarshal(j.IntentPayload, &payload); err != nil {
			mcFail(ctx, s, j, "invalid job payload: "+err.Error())
			return
		}
	}
	runtime := payload.Runtime
	if runtime == nil {
		runtime = map[string]interface{}{}
	}
	prompt, _ := runtime["prompt"].(string)
	if strings.TrimSpace(prompt) == "" {
		mcFail(ctx, s, j, "missing prompt in payload.runtime")
		return
	}
	modelCode, err := mcVideoModelCode(mc, runtime)
	if err != nil {
		mcFail(ctx, s, j, err.Error())
		return
	}
	refImages := mcURLList(runtime, "reference_image_urls")
	if len(refImages) == 0 {
		mcFail(ctx, s, j, "视频任务至少需要 1 张参考图（reference_image_urls）")
		return
	}
	for i, u := range refImages {
		if err := mcRequirePublicURL(u); err != nil {
			mcFail(ctx, s, j, fmt.Sprintf("参考图[%d] %s", i+1, err.Error()))
			return
		}
	}
	refAudios := mcURLList(runtime, "reference_audio_urls")
	for i, u := range refAudios {
		if err := mcRequirePublicURL(u); err != nil {
			mcFail(ctx, s, j, fmt.Sprintf("参考音频[%d] %s", i+1, err.Error()))
			return
		}
	}

	// 断点续跑锚点：与图片同一套 019 两列，读到已有 task 就只续查，绝不重发。
	taskID, knownFiles, err := s.GatewayTask(ctx, j.ID)
	if err != nil {
		mcFail(ctx, s, j, "cannot read gateway_task_id (apply migration 019_gateway_task.sql): "+err.Error())
		return
	}

	key, err := mc.Creds.GatewayKey(ctx, j.WorkspaceID)
	if err != nil {
		mcFail(ctx, s, j, "工作区未配置模型中心访问 Key（请在设置里填写后再重试）")
		return
	}
	client := modelcenter.New(mc.BaseURL, key, mc.HTTP)

	if taskID != "" {
		Logger.Info("modelcenter: resuming existing video task", "job_id", j.ID, "gateway_task_id", taskID, "gateway_files", len(knownFiles))
		mcAwaitResult(ctx, s, mc, client, j, taskID, runtime, "video")
		return
	}

	in := mcVideoInput(runtime, prompt, refImages, refAudios)
	task, err := client.CreateVideoTask(ctx, modelCode, in, j.ID)
	if err != nil {
		var apiErr *modelcenter.APIError
		if errors.As(err, &apiErr) && apiErr.Status >= 400 && apiErr.Status < 500 && !apiErr.ExecutionUncertain {
			// 明确拒绝（鉴权/参数/额度/参考图不可达）：重发没有意义。
			mcFail(ctx, s, j, "modelcenter rejected video task: "+apiErr.Code+": "+apiErr.Message)
			return
		}
		// 其余视为结果未知：可能已受理并计费。不重发，交人工核实。
		mcFail(ctx, s, j, "modelcenter submit outcome unknown; NOT resubmitted: "+err.Error())
		return
	}
	taskID = strings.TrimSpace(task.TaskID)
	if taskID == "" {
		mcFail(ctx, s, j, "modelcenter accepted but returned empty task_id")
		return
	}
	if err := s.RecordGatewayTask(ctx, j.ID, taskID, nil); err != nil {
		mcFail(ctx, s, j, "modelcenter: accepted task "+taskID+" but failed to persist gateway_task_id: "+err.Error()+
			"; 需人工核实该任务，勿重发")
		return
	}
	Logger.Info("modelcenter: video task accepted", "job_id", j.ID, "gateway_task_id", taskID)
	mcAwaitResult(ctx, s, mc, client, j, taskID, runtime, "video")
}

// mcVideoModelCode 决定这次用哪个视频模型：runtime.model_code 优先，其次部署配置。
func mcVideoModelCode(mc ModelCenterOptions, runtime map[string]interface{}) (string, error) {
	if v, ok := runtime["model_code"].(string); ok && strings.TrimSpace(v) != "" {
		return strings.TrimSpace(v), nil
	}
	if code := strings.TrimSpace(mc.VideoModelCode); code != "" {
		return code, nil
	}
	return "", errors.New("modelcenter: video model code is not configured (job runtime has no model_code)")
}

// mcVideoInput 只透传调用方真实给过的字段，不补平台默认值。
func mcVideoInput(runtime map[string]interface{}, prompt string, refImages, refAudios []string) modelcenter.VideoInput {
	in := modelcenter.VideoInput{Prompt: prompt, ReferenceImageURLs: refImages}
	if len(refAudios) > 0 {
		in.ReferenceAudioURLs = refAudios
	}
	if d, ok := mcInt(runtime["duration"]); ok && d > 0 {
		in.Duration = d
	}
	if v, ok := runtime["resolution"].(string); ok {
		in.Resolution = strings.TrimSpace(v)
	}
	if f, ok := runtime["seed"].(float64); ok && f > 0 {
		in.Seed = int64(f)
	}
	return in
}

// mcRequirePublicURL 校验「上游自己去拉」的地址必须是公网 HTTP(S)。
// 本地/内网地址在 AutoDL 上不可达，提交只会白扣一次排队与失败，所以在提交前拦住。
func mcRequirePublicURL(raw string) error {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return errors.New("为空")
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" {
		return errors.New("不是合法的 HTTP(S) 地址")
	}
	host := strings.ToLower(u.Hostname())
	if host == "localhost" || strings.HasSuffix(host, ".localhost") || strings.HasSuffix(host, ".local") {
		return errors.New("是本地地址，上游取不到；请提供公网可访问的地址")
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsUnspecified() {
			return errors.New("是内网/本机地址，上游取不到；请提供公网可访问的地址")
		}
	}
	return nil
}

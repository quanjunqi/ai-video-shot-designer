// 对话（chat.text）能力：把文本生成整段交给模型中心，应用侧不再自建协议模板。
//
// 为什么单独一个文件：图片是「提交 → 轮询 → 下载」的异步任务，文本是「一次请求拿整段」
// 的同步调用。文本响应丢失也可能已经执行/计费，且不能续查正文，不得自动重发。
//
// 只用非流式（stream=false）：本仓库目前没有可消费 SSE 的调用方，凭空支持流式只会多一条
// 没人验证的路径。要流式时再加，不加"看起来支持"的开关。
package modelcenter

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// ChatMessage 是契约 Message。role 只允许 system / user / assistant。
type ChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// ChatInput 是契约 ChatInput。max_output_tokens / temperature 为 nil 时不下发，
// 让上游用自己声明的默认值（应用不替模型猜默认）。
type ChatInput struct {
	Messages        []ChatMessage `json:"messages"`
	MaxOutputTokens *int          `json:"max_output_tokens,omitempty"`
	Temperature     *float64      `json:"temperature,omitempty"`
}

// ChatUsage 是契约 Usage 里应用要用的部分。未知保持 nil，不伪装成 0。
type ChatUsage struct {
	InputTokens  *int   `json:"input_tokens"`
	OutputTokens *int   `json:"output_tokens"`
	Source       string `json:"source"`
}

// ChatOutput 是契约 ChatResponse.output。
type ChatOutput struct {
	Message      ChatMessage `json:"message"`
	FinishReason string      `json:"finish_reason"`
}

// ChatResponse 是契约 ChatResponse（只取应用要用的字段）。
type ChatResponse struct {
	RequestID       string     `json:"request_id"`
	ModelCode       string     `json:"model_code"`
	ContractVersion string     `json:"contract_version"`
	ReleaseID       string     `json:"release_id"`
	Output          ChatOutput `json:"output"`
	Usage           ChatUsage  `json:"usage"`
}

// Chat 发起一次非流式对话（POST /internal/ai/v1/chat）。
//
// 失败原样返回 APIError（含上游错误码），调用方负责决定给用户看什么；
// 这里不重试：文本重试等于重复计费，交给人决定。
func (c *Client) Chat(ctx context.Context, modelCode string, input ChatInput) (ChatResponse, error) {
	var out ChatResponse
	if !c.Configured() {
		return out, ErrNotConfigured
	}
	modelCode = strings.TrimSpace(modelCode)
	if modelCode == "" {
		return out, errors.New("modelcenter: model code is required")
	}
	if err := validateChatMessages(input.Messages); err != nil {
		return out, err
	}
	payload := struct {
		ModelCode string    `json:"model_code"`
		Input     ChatInput `json:"input"`
		Stream    bool      `json:"stream"`
	}{ModelCode: modelCode, Input: input, Stream: false}
	resp, err := c.send(ctx, http.MethodPost, BasePath+"/chat", payload)
	if err != nil {
		return out, &ChatFailure{Stage: "transport", cause: err}
	}
	defer resp.Body.Close()
	out.RequestID = SafeChatID(resp.Header.Get("X-Request-ID"))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return out, decodeAPIError(resp)
	}
	dec := json.NewDecoder(io.LimitReader(resp.Body, 8<<20))
	if err := dec.Decode(&out); err != nil {
		return out, &ChatFailure{Stage: "decode", HTTPStatus: resp.StatusCode, cause: err}
	}
	out.RequestID = SafeChatID(out.RequestID)
	if out.Output.FinishReason == "length" {
		return out, &ChatFailure{Stage: "truncated_output", HTTPStatus: resp.StatusCode}
	}
	if strings.TrimSpace(out.Output.Message.Content) == "" {
		// 契约要求 output.message.content 存在（可以是空串）。空内容意味着这次调用
		// 没有可用产出，当成失败比让上层把空串当结果更诚实。
		return out, &ChatFailure{Stage: "empty_output", HTTPStatus: resp.StatusCode}
	}
	return out, nil
}

// validateChatMessages 在本地拦掉契约必然拒绝的请求（省一次往返）。
func validateChatMessages(msgs []ChatMessage) error {
	if len(msgs) == 0 {
		return errors.New("modelcenter: at least one message is required")
	}
	for i, m := range msgs {
		switch m.Role {
		case "system", "user", "assistant":
		default:
			return fmt.Errorf("modelcenter: message %d has unsupported role %q", i, m.Role)
		}
		if strings.TrimSpace(m.Content) == "" {
			return fmt.Errorf("modelcenter: message %d has empty content", i)
		}
	}
	return nil
}

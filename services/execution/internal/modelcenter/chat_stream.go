package modelcenter

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
)

// ChatStream submits a chat request with stream=true and consumes the model
// center's SSE protocol. The caller still receives one ChatResponse; this is
// an upstream transport choice, not a public streaming API.
func (c *Client) ChatStream(ctx context.Context, modelCode string, input ChatInput) (ChatResponse, error) {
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
	}{ModelCode: modelCode, Input: input, Stream: true}
	body, err := json.Marshal(payload)
	if err != nil {
		return out, fmt.Errorf("modelcenter: encode chat stream payload: %w", err)
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+BasePath+"/chat", strings.NewReader(string(body)))
	if err != nil {
		return out, fmt.Errorf("modelcenter: build chat stream request: %w", err)
	}
	req.Header.Set("Authorization", "Bearer "+c.key)
	req.Header.Set("Accept", "text/event-stream")
	req.Header.Set("Content-Type", "application/json")
	resp, err := c.http.Do(req)
	if err != nil {
		return out, &ChatFailure{Stage: "transport", cause: err}
	}
	defer resp.Body.Close()
	out.RequestID = SafeChatID(resp.Header.Get("X-Request-ID"))
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		return out, decodeAPIError(resp)
	}
	if !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		return out, &ChatFailure{Stage: "decode", HTTPStatus: resp.StatusCode, cause: errors.New("modelcenter: chat stream response is not SSE")}
	}
	return readChatStream(resp.Body, out.RequestID)
}

func readChatStream(reader io.Reader, requestID string) (ChatResponse, error) {
	var out ChatResponse
	out.RequestID = requestID
	var text strings.Builder
	finish := ""
	done := false
	scanner := bufio.NewScanner(io.LimitReader(reader, (16<<20)+1))
	scanner.Buffer(make([]byte, 4096), 1<<20)
	var eventName string
	var data strings.Builder
	process := func() error {
		if data.Len() == 0 {
			return nil
		}
		raw := strings.TrimSpace(data.String())
		data.Reset()
		if raw == "" {
			return nil
		}
		switch eventName {
		case "start":
			var event struct {
				RequestID       string `json:"request_id"`
				ModelCode       string `json:"model_code"`
				ContractVersion string `json:"contract_version"`
				ReleaseID       string `json:"release_id"`
			}
			if err := json.Unmarshal([]byte(raw), &event); err != nil {
				return fmt.Errorf("modelcenter: decode chat stream start: %w", err)
			}
			if event.RequestID != "" {
				out.RequestID = SafeChatID(event.RequestID)
			}
			out.ModelCode = event.ModelCode
			out.ContractVersion = event.ContractVersion
			out.ReleaseID = event.ReleaseID
		case "delta":
			var event struct {
				Text string `json:"text"`
			}
			if err := json.Unmarshal([]byte(raw), &event); err != nil {
				return fmt.Errorf("modelcenter: decode chat stream delta: %w", err)
			}
			if text.Len()+len(event.Text) > 16<<20 {
				return errors.New("modelcenter: chat stream output exceeds limit")
			}
			text.WriteString(event.Text)
		case "usage":
			var event struct {
				Usage ChatUsage `json:"usage"`
			}
			if err := json.Unmarshal([]byte(raw), &event); err != nil {
				return fmt.Errorf("modelcenter: decode chat stream usage: %w", err)
			}
			out.Usage = event.Usage
		case "done":
			var event struct {
				FinishReason string `json:"finish_reason"`
			}
			if err := json.Unmarshal([]byte(raw), &event); err != nil {
				return fmt.Errorf("modelcenter: decode chat stream done: %w", err)
			}
			finish = event.FinishReason
			done = true
		case "error":
			var event struct {
				RequestID string       `json:"request_id"`
				Error     *ErrorDetail `json:"error"`
			}
			if err := json.Unmarshal([]byte(raw), &event); err != nil || event.Error == nil {
				return errors.New("modelcenter: decode chat stream error")
			}
			return &APIError{Status: http.StatusBadGateway, ErrorDetail: *event.Error, RequestID: event.RequestID}
		}
		return nil
	}
	for scanner.Scan() {
		line := scanner.Text()
		switch {
		case strings.HasPrefix(line, "event:"):
			eventName = strings.TrimSpace(strings.TrimPrefix(line, "event:"))
		case strings.HasPrefix(line, "data:"):
			value := strings.TrimPrefix(line, "data:")
			if data.Len()+len(value) > 1<<20 {
				return out, errors.New("modelcenter: chat stream event exceeds limit")
			}
			data.WriteString(value)
			data.WriteByte('\n')
		case line == "":
			if err := process(); err != nil {
				return out, err
			}
			eventName = ""
		}
	}
	if err := scanner.Err(); err != nil {
		return out, &ChatFailure{Stage: "decode", cause: err}
	}
	if err := process(); err != nil {
		return out, err
	}
	if !done || finish == "" {
		return out, &ChatFailure{Stage: "decode", cause: errors.New("modelcenter: chat stream ended without done event")}
	}
	if finish == "length" {
		return out, &ChatFailure{Stage: "truncated_output"}
	}
	content := text.String()
	if strings.TrimSpace(content) == "" {
		return out, &ChatFailure{Stage: "empty_output"}
	}
	out.Output = ChatOutput{Message: ChatMessage{Role: "assistant", Content: content}, FinishReason: finish}
	return out, nil
}

package modelcenter

// ChatFailure exposes safe diagnostics; Error never includes a URL or body.
type ChatFailure struct {
	Stage      string // transport, decode, empty_output, truncated_output
	HTTPStatus int
	cause      error
}

func (e *ChatFailure) Error() string { return "modelcenter: chat " + e.Stage }
func (e *ChatFailure) Unwrap() error { return e.cause }

// SafeChatID bounds identifiers before they enter logs or user messages.
func SafeChatID(value string) string {
	if len(value) > 128 {
		return ""
	}
	for _, c := range value {
		if !(c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_') {
			return ""
		}
	}
	return value
}

func SafeFinishReason(value string) string {
	switch value {
	case "", "stop", "length", "content_filter", "tool_calls":
		return value
	default:
		return "other"
	}
}

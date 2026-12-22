package httpapi

import "testing"

func TestVideoAudioPolicyIsLocalAndValidated(t *testing.T) {
	for _, value := range []any{"silent", "preserve", "mute", true, 1} {
		runtime, why := gatewayVideoRuntime(map[string]interface{}{"prompt": "p", "first_frame_url": "https://example.com/a", "last_frame_url": "https://example.com/b", "audio_policy": value}, nil)
		valid := value == "silent" || value == "preserve"
		if valid && (why != "" || runtime["audio_policy"] != value) {
			t.Fatal("valid policy lost", value, why)
		}
		if !valid && why == "" {
			t.Fatal("invalid policy accepted", value)
		}
	}
}

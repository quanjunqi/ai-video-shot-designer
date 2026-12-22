package httpserver

import (
	"net/http"
	"shotdesigner/shared/taskrun"
)

func (s *server) taskClient(r *http.Request) *http.Client {
	if !taskrun.IsRun(r) {
		return s.httpClient
	}
	// Copy configuration only; the transport/connection pool remains shared.
	client := *s.httpClient
	client.Timeout = taskrun.Effective(s.taskRunTimeout) + taskrun.ProxyGrace
	return &client
}

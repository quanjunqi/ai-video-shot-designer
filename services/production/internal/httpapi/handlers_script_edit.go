package httpapi

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"

	"shotdesigner/services/production/internal/scriptedit"
)

type ScriptEditStore interface {
	Edit(context.Context, string, string, string, string, string, scriptedit.Input) (scriptedit.Result, error)
	Get(context.Context, string, string, string) (scriptedit.Result, error)
}

func (h Handler) editEpisodeScript(w http.ResponseWriter, r *http.Request) {
	workspace, actor, ok := h.identity(w, r)
	if !ok {
		return
	}
	if h.ScriptEditStore == nil {
		writeError(w, http.StatusServiceUnavailable, "NOT_READY", "script editor unavailable")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 2*1024*1024+4096)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	var input scriptedit.Input
	if err := decoder.Decode(&input); err != nil {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid script edit")
		return
	}
	var extra any
	if err := decoder.Decode(&extra); !errors.Is(err, io.EOF) {
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "unexpected trailing content")
		return
	}
	result, err := h.ScriptEditStore.Edit(r.Context(), workspace, actor, r.PathValue("projectID"), r.PathValue("episodeID"), r.Header.Get("Idempotency-Key"), input)
	if err != nil {
		scriptEditError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func (h Handler) getScriptEdit(w http.ResponseWriter, r *http.Request) {
	workspace, _, ok := h.identity(w, r)
	if !ok {
		return
	}
	if h.ScriptEditStore == nil {
		writeError(w, http.StatusServiceUnavailable, "NOT_READY", "script editor unavailable")
		return
	}
	result, err := h.ScriptEditStore.Get(r.Context(), workspace, r.PathValue("projectID"), r.PathValue("requestKey"))
	if err != nil {
		scriptEditError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, result)
}

func scriptEditError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, scriptedit.ErrInvalid):
		writeError(w, http.StatusBadRequest, "BAD_REQUEST", "剧本内容或版本范围无效")
	case errors.Is(err, scriptedit.ErrConflict):
		writeError(w, http.StatusConflict, "CONFLICT", "剧本或草稿已变化，请重新读取后核对")
	case errors.Is(err, scriptedit.ErrNotFound):
		writeError(w, http.StatusNotFound, "NOT_FOUND", "未找到剧集或保存结果")
	default:
		slog.Error("script edit failed", "error", err)
		writeError(w, http.StatusInternalServerError, "INTERNAL", "剧本保存失败，请查询保存结果")
	}
}

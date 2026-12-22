package episode

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"shotdesigner/services/production/internal/scriptedit"
)

type PostgresStore struct {
	Pool *pgxpool.Pool
}

// ListByProject 列出项目下的所有剧集
func (store PostgresStore) ListByProject(ctx context.Context, workspace, projectID string) ([]Episode, error) {
	rows, err := store.Pool.Query(ctx, `SELECT
		workspace_id, project_id, id, index, title, summary,
		source_span_start, source_span_end, stage, status, counts,
		blocked_by, script_checked, script_draft, interpretation,
		interpretation_confirmed, execution_target, stage_models,
		performance, scene_variants, directing, directing_step,
		executable_units, production, created_at, updated_at, source_version
		FROM episodes WHERE workspace_id = $1 AND project_id = $2
		ORDER BY index ASC`, workspace, projectID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var episodes []Episode
	for rows.Next() {
		ep, err := scanEpisode(rows)
		if err != nil {
			return nil, err
		}
		episodes = append(episodes, ep)
	}
	return episodes, rows.Err()
}

// Get 获取单个剧集
func (store PostgresStore) Get(ctx context.Context, workspace, projectID, episodeID string) (Episode, error) {
	row := store.Pool.QueryRow(ctx, `SELECT
		workspace_id, project_id, id, index, title, summary,
		source_span_start, source_span_end, stage, status, counts,
		blocked_by, script_checked, script_draft, interpretation,
		interpretation_confirmed, execution_target, stage_models,
		performance, scene_variants, directing, directing_step,
		executable_units, production, created_at, updated_at, source_version
		FROM episodes WHERE workspace_id = $1 AND project_id = $2 AND id = $3`,
		workspace, projectID, episodeID)
	ep, err := scanEpisode(row)
	if errors.Is(err, pgx.ErrNoRows) {
		return Episode{}, ErrNotFound
	}
	return ep, err
}

// Create 创建剧集
func (store PostgresStore) Create(ctx context.Context, workspace, projectID string, input CreateInput) (Episode, error) {
	if err := input.Validate(); err != nil {
		return Episode{}, err
	}
	_, err := store.Pool.Exec(ctx, `INSERT INTO episodes
		(workspace_id, project_id, id, index, title, summary, source_span_start, source_span_end, source_version)
		SELECT $1,$2,$3,$4,$5,$6,$7,$8,current_source_version FROM projects WHERE workspace_id=$1 AND id=$2`,
		workspace, projectID, input.ID, input.Index, input.Title,
		input.Summary, input.SourceSpanStart, input.SourceSpanEnd)
	if err != nil {
		return Episode{}, err
	}
	return store.Get(ctx, workspace, projectID, input.ID)
}

// Update 更新剧集（部分更新，只更新非 nil 字段）
func (store PostgresStore) Update(ctx context.Context, workspace, projectID, episodeID string, input UpdateInput) (Episode, error) {
	guardSource := input.SourceSpanStart != nil || input.SourceSpanEnd != nil
	// Draft writes require the dedicated hash-checked, idempotent script API.
	if input.ScriptDraft != nil || (guardSource && (input.ExpectedSourceVersion == nil || *input.ExpectedSourceVersion < 1 || input.SourceSpanStart == nil || input.SourceSpanEnd == nil || *input.SourceSpanStart < 0 || *input.SourceSpanEnd <= *input.SourceSpanStart)) {
		return Episode{}, ErrInvalid
	}
	if guardSource {
		var source string
		err := store.Pool.QueryRow(ctx, `SELECT s.content FROM source_versions s JOIN projects p ON p.workspace_id=s.workspace_id AND p.id=s.project_id AND p.current_source_version=s.version WHERE s.workspace_id=$1 AND s.project_id=$2 AND s.version=$3`, workspace, projectID, *input.ExpectedSourceVersion).Scan(&source)
		if errors.Is(err, pgx.ErrNoRows) {
			return Episode{}, ErrConflict
		}
		if err != nil {
			return Episode{}, err
		}
		// Immutable source can be validated before acquiring the version lock.
		// The replacement helper validates UTF-16 bounds and surrogate alignment.
		if _, _, err := scriptedit.Replace(source, *input.SourceSpanStart, *input.SourceSpanEnd, ""); err != nil {
			return Episode{}, ErrInvalid
		}
	}
	// 构建动态更新语句
	var sets []string
	var args []interface{}
	argIdx := 1

	// 动态 SET 白名单（BE-PGX-001）：列名仅来自下方 addSet("字面量", …) 硬编码调用，
	// 值全部 $N 参数化；禁止将请求体字段名拼入 col。
	addSet := func(col string, val interface{}) {
		sets = append(sets, fmt.Sprintf("%s = $%d", col, argIdx))
		args = append(args, val)
		argIdx++
	}

	if input.Title != nil {
		addSet("title", *input.Title)
	}
	if input.Summary != nil {
		addSet("summary", *input.Summary)
	}
	if input.SourceSpanStart != nil {
		addSet("source_span_start", *input.SourceSpanStart)
	}
	if input.SourceSpanEnd != nil {
		addSet("source_span_end", *input.SourceSpanEnd)
	}
	if input.Stage != nil {
		addSet("stage", *input.Stage)
	}
	if input.Status != nil {
		addSet("status", *input.Status)
	}
	if input.Counts != nil {
		addSet("counts", input.Counts)
	}
	if input.BlockedBy != nil {
		addSet("blocked_by", *input.BlockedBy)
	}
	if input.ScriptChecked != nil {
		addSet("script_checked", *input.ScriptChecked)
	}
	if input.ScriptDraft != nil {
		addSet("script_draft", *input.ScriptDraft)
	}
	if input.Interpretation != nil {
		addSet("interpretation", input.Interpretation)
	}
	if input.InterpretationConfirmed != nil {
		addSet("interpretation_confirmed", *input.InterpretationConfirmed)
	}
	if input.ExecutionTarget != nil {
		addSet("execution_target", input.ExecutionTarget)
	}
	if input.StageModels != nil {
		addSet("stage_models", input.StageModels)
	}
	if input.Performance != nil {
		addSet("performance", input.Performance)
	}
	if input.SceneVariants != nil {
		addSet("scene_variants", input.SceneVariants)
	}
	if input.Directing != nil {
		addSet("directing", input.Directing)
	}
	if input.DirectingStep != nil {
		addSet("directing_step", *input.DirectingStep)
	}
	if input.ExecutableUnits != nil {
		addSet("executable_units", input.ExecutableUnits)
	}
	if input.Production != nil {
		// 按单元 id 合并：整段回写时，客户端没有的字段从库里补回（显式 null 才清除）。
		// 见 production_merge.go 里「旧页面回写抹掉静帧」的真实事故说明。
		current, err := store.Get(ctx, workspace, projectID, episodeID)
		if err != nil {
			return Episode{}, err
		}
		merged, err := mergeProduction(current.Production, input.Production)
		if err != nil {
			return Episode{}, err
		}
		addSet("production", merged)
	}

	if len(sets) == 0 {
		return store.Get(ctx, workspace, projectID, episodeID)
	}

	sets = append(sets, fmt.Sprintf("updated_at = now()"))
	args = append(args, workspace, projectID, episodeID)

	query := fmt.Sprintf(`UPDATE episodes SET %s WHERE workspace_id = $%d AND project_id = $%d AND id = $%d`,
		strings.Join(sets, ", "), argIdx, argIdx+1, argIdx+2)
	if guardSource {
		args = append(args, *input.ExpectedSourceVersion)
		// Lock the same project row as atomic script edits, then compare both
		// versions. A stale split cannot overwrite ranges of a newer source.
		query = fmt.Sprintf(`WITH locked_source AS MATERIALIZED (
		 SELECT current_source_version FROM projects WHERE workspace_id=$%d AND id=$%d FOR UPDATE
		) %s AND source_version=$%d AND EXISTS (SELECT 1 FROM locked_source WHERE current_source_version=$%d)`, argIdx, argIdx+1, query, argIdx+3, argIdx+3)
	}

	cmdTag, err := store.Pool.Exec(ctx, query, args...)
	if err != nil {
		return Episode{}, err
	}
	if cmdTag.RowsAffected() == 0 {
		if guardSource {
			if _, err := store.Get(ctx, workspace, projectID, episodeID); err != nil {
				return Episode{}, err
			}
			return Episode{}, ErrConflict
		}
		return Episode{}, ErrNotFound
	}
	return store.Get(ctx, workspace, projectID, episodeID)
}

// Delete 删除剧集
func (store PostgresStore) Delete(ctx context.Context, workspace, projectID, episodeID string) error {
	cmdTag, err := store.Pool.Exec(ctx,
		`DELETE FROM episodes WHERE workspace_id = $1 AND project_id = $2 AND id = $3`,
		workspace, projectID, episodeID)
	if err != nil {
		return err
	}
	if cmdTag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// scanEpisode 从行扫描 Episode
func scanEpisode(row pgx.Row) (Episode, error) {
	var ep Episode
	err := row.Scan(
		&ep.WorkspaceID, &ep.ProjectID, &ep.ID, &ep.Index, &ep.Title, &ep.Summary,
		&ep.SourceSpanStart, &ep.SourceSpanEnd, &ep.Stage, &ep.Status, &ep.Counts,
		&ep.BlockedBy, &ep.ScriptChecked, &ep.ScriptDraft, &ep.Interpretation,
		&ep.InterpretationConfirmed, &ep.ExecutionTarget, &ep.StageModels,
		&ep.Performance, &ep.SceneVariants, &ep.Directing, &ep.DirectingStep,
		&ep.ExecutableUnits, &ep.Production, &ep.CreatedAt, &ep.UpdatedAt, &ep.SourceVersion,
	)
	return ep, err
}

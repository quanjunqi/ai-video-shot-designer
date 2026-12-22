-- TASK-FLOW-002: project-owned visual foundation snapshot; existing projects unchanged.
ALTER TABLE projects ADD COLUMN project_look jsonb NOT NULL DEFAULT '{}'::jsonb;
COMMENT ON COLUMN projects.project_look IS 'Project-owned visual foundation snapshot, independent from shared style templates';

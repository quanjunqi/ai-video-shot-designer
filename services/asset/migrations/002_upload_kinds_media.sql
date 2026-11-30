-- 生成结果（图片/视频/音频）由执行服务经 /internal/v1/assets/uploads 直接落库，
-- kind 传的是媒体类型；001 只允许创作素材分类，导致执行侧 422 INVALID_UPLOAD。
-- 这里把媒体类型并入白名单，原有分类保持不变。
ALTER TABLE asset_uploads DROP CONSTRAINT asset_uploads_kind_check;
ALTER TABLE asset_uploads
    ADD CONSTRAINT asset_uploads_kind_check
    CHECK (kind IN ('character', 'prop', 'scene', 'script', 'other', 'image', 'video', 'audio'));

-- 统一视频雪碧图配方（specs/canvas/timeline/timeline-sprite-filmstrip.md 规则 8.1）：
-- 格高驱动几何（cellHeight 128）、最多 64 格，单图改为多行网格。
-- 既有部署通过本迁移升级配方行；新鲜环境由启动播种写入同一默认值（播种不更新既有行）。
UPDATE "media_profiles"
SET "params" = '{"cellHeight":128,"format":"webp","maxFrames":64,"minFrames":8,"quality":78,"secondsPerFrame":0.5,"source":"proxy"}',
    "updated_at" = now()
WHERE "id" = 'sprite.storyboard';

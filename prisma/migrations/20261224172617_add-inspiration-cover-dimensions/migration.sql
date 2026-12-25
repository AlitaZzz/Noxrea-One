-- AlterTable
ALTER TABLE "inspiration_entries" ADD COLUMN     "cover_height" INTEGER,
ADD COLUMN     "cover_width" INTEGER;

-- Comments
COMMENT ON COLUMN "inspiration_entries"."cover_width" IS '镜像封面转码后的实际像素宽度（specs/platform/inspiration-hub.md 规则 5；仅 cover_status = ready 时有效，前台瀑布流据此在加载前确定比例）。';
COMMENT ON COLUMN "inspiration_entries"."cover_height" IS '镜像封面转码后的实际像素高度（specs/platform/inspiration-hub.md 规则 5；仅 cover_status = ready 时有效）。';

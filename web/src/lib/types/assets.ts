/**
 * 资产的纯类型（分类枚举）。
 *
 * 源自 `@leosa/shared/asset`，`lib/constants.ts` 的 ASSET_CATEGORIES 需要它，
 * 而 lib 不允许反向依赖领域层。资产实体类型从这里转出，作为 `@/entities/asset`
 * 公共契约的一部分。
 */

export type { AssetType } from "@leosa/shared/asset";

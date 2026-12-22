/**
 * 管理后台展示格式化纯函数：字节 / 配额 / 时间 / 比例 / 环比 / 短 ID / 日期标签。
 */
import { describe, expect, it } from "vitest";

import {
  computeDelta,
  formatAuditUtcDateTime,
  formatClockSkewSeconds,
  formatCount,
  formatDayLabel,
  formatIsoDateTime,
  formatLatencyMs,
  formatNullableBytes,
  formatPercentValue,
  formatQuotaBytes,
  formatQuotaMb,
  formatRatioPercent,
  formatStorageBytes,
  formatTaskDuration,
  parseAuditUtcDate,
  parseFiniteNumber,
  quotaUsagePercent,
  shortTaskId,
  toAuditUtcDateRangeIso,
} from "@/features/admin/format";
import i18n from "@/lib/i18n/config";

describe("字节与配额格式化", () => {
  it("formatStorageBytes：0 / 空值 / 非法值显式显示 0 B，单位覆盖 B 至 TB / PB", () => {
    expect(formatStorageBytes(null)).toBe("0 B");
    expect(formatStorageBytes(undefined)).toBe("0 B");
    expect(formatStorageBytes(Number.NaN)).toBe("0 B");
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(-5)).toBe("0 B");
    expect(formatStorageBytes(1023)).toBe("1023 B");
    expect(formatStorageBytes(1024)).toBe("1.0 KB");
    expect(formatStorageBytes(1536)).toBe("1.5 KB");
    expect(formatStorageBytes(10 * 1024 * 1024)).toBe("10.0 MB");
    expect(formatStorageBytes(500 * 1024 * 1024)).toBe("500 MB");
    expect(formatStorageBytes(1024 ** 3)).toBe("1.0 GB");
    expect(formatStorageBytes(1024 ** 4)).toBe("1.0 TB");
    expect(formatStorageBytes(2.5 * 1024 ** 4)).toBe("2.5 TB");
    expect(formatStorageBytes(1024 ** 5)).toBe("1.0 PB");
    expect(formatStorageBytes(2048 * 1024 ** 5)).toBe("2048 PB");
  });

  it("formatQuotaMb：0 及以下显示不限量文案，其余按 MB 换算字节格式化", () => {
    expect(formatQuotaMb(0, "不限量")).toBe("不限量");
    expect(formatQuotaMb(-1, "不限量")).toBe("不限量");
    expect(formatQuotaMb(1, "不限量")).toBe("1.0 MB");
    expect(formatQuotaMb(10, "不限量")).toBe("10.0 MB");
    expect(formatQuotaMb(200, "不限量")).toBe("200 MB");
  });

  it("formatQuotaBytes：null / 0 为不限量", () => {
    expect(formatQuotaBytes(null, "不限额")).toBe("不限额");
    expect(formatQuotaBytes(undefined, "不限额")).toBe("不限额");
    expect(formatQuotaBytes(0, "不限额")).toBe("不限额");
    expect(formatQuotaBytes(1024, "不限额")).toBe("1.0 KB");
  });
});

describe("时间与比例格式化", () => {
  it("formatIsoDateTime：空值与非法值返回 fallback，合法值输出带年份的本地时间", () => {
    expect(formatIsoDateTime(null)).toBe("—");
    expect(formatIsoDateTime(undefined)).toBe("—");
    expect(formatIsoDateTime("")).toBe("—");
    expect(formatIsoDateTime("not-a-date")).toBe("—");
    expect(formatIsoDateTime("not-a-date", "N/A")).toBe("N/A");
    const iso = "2026-01-02T03:04:05.000Z";
    const d = new Date(Date.parse(iso));
    const pad = (n: number) => String(n).padStart(2, "0");
    const expected = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    expect(formatIsoDateTime(iso)).toBe(expected);
    expect(formatIsoDateTime(iso)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it("formatAuditUtcDateTime：审计时间按 UTC 展示，非法值为 fallback", () => {
    expect(formatAuditUtcDateTime(null)).toBe("—");
    expect(formatAuditUtcDateTime("not-a-date")).toBe("—");
    expect(formatAuditUtcDateTime("2026-12-19T10:00:05.123Z")).toBe("2026-12-19 10:00");
  });

  it("parseAuditUtcDate：严格解析 UTC 日期文本，非法日期返回 null", () => {
    expect(parseAuditUtcDate("2026-12-19")?.toISOString()).toBe("2026-12-19T00:00:00.000Z");
    expect(parseAuditUtcDate("0000-01-01")?.toISOString()).toBe("0000-01-01T00:00:00.000Z");
    expect(parseAuditUtcDate("0001-01-01")?.toISOString()).toBe("0001-01-01T00:00:00.000Z");
    expect(parseAuditUtcDate("2026-02-29")).toBeNull();
    expect(parseAuditUtcDate("2026-02-30")).toBeNull();
    expect(parseAuditUtcDate("2026-12-19 00:00")).toBeNull();
    expect(parseAuditUtcDate("not-a-date")).toBeNull();
  });

  it("toAuditUtcDateRangeIso：结束日期含当天，转换为次日 00:00 UTC 的排他 to", () => {
    expect(toAuditUtcDateRangeIso({})).toEqual({ from: undefined, to: undefined });
    expect(toAuditUtcDateRangeIso({ from: "2026-12-19" })).toEqual({
      from: "2026-12-19T00:00:00.000Z",
      to: undefined,
    });
    expect(toAuditUtcDateRangeIso({ to: "2026-12-21" })).toEqual({
      from: undefined,
      to: "2026-12-22T00:00:00.000Z",
    });
    expect(toAuditUtcDateRangeIso({ from: "2026-12-19", to: "2026-12-21" })).toEqual({
      from: "2026-12-19T00:00:00.000Z",
      to: "2026-12-22T00:00:00.000Z",
    });
    expect(toAuditUtcDateRangeIso({ from: "2026-12-19", to: "2026-12-19" })).toEqual({
      from: "2026-12-19T00:00:00.000Z",
      to: "2026-12-20T00:00:00.000Z",
    });
    expect(toAuditUtcDateRangeIso({ from: "2026-12-21", to: "2026-12-19" })).toEqual({});
    expect(toAuditUtcDateRangeIso({ from: "bad", to: "bad" })).toEqual({
      from: undefined,
      to: undefined,
    });
  });

  it("formatClockSkewSeconds：两位小数输出，近零归零避免 -0.00", () => {
    expect(formatClockSkewSeconds(0)).toBe("0.00");
    expect(formatClockSkewSeconds(-0)).toBe("0.00");
    expect(formatClockSkewSeconds(0.004)).toBe("0.00");
    expect(formatClockSkewSeconds(-0.0049)).toBe("0.00");
    expect(formatClockSkewSeconds(0.005)).toBe("0.01");
    expect(formatClockSkewSeconds(-0.5)).toBe("-0.50");
    expect(formatClockSkewSeconds(1.256)).toBe("1.26");
  });

  it("formatRatioPercent：空值为 fallback，按位数输出百分比", () => {
    expect(formatRatioPercent(null)).toBe("—");
    expect(formatRatioPercent(undefined)).toBe("—");
    expect(formatRatioPercent(Number.NaN)).toBe("—");
    expect(formatRatioPercent(null, 1, "N/A")).toBe("N/A");
    expect(formatRatioPercent(0)).toBe("0.0%");
    expect(formatRatioPercent(0.125)).toBe("12.5%");
    expect(formatRatioPercent(0.125, 2)).toBe("12.50%");
    expect(formatRatioPercent(1)).toBe("100.0%");
  });

  it("quotaUsagePercent：无配额返回 null，不钳制超限比例", () => {
    expect(quotaUsagePercent(10, null)).toBeNull();
    expect(quotaUsagePercent(10, 0)).toBeNull();
    expect(quotaUsagePercent(50, 200)).toBe(25);
    expect(quotaUsagePercent(300, 200)).toBe(150);
  });

  it("formatNullableBytes：缺失显示 fallback，0 显式显示 0 B", () => {
    expect(formatNullableBytes(null)).toBe("—");
    expect(formatNullableBytes(undefined)).toBe("—");
    expect(formatNullableBytes(0)).toBe("0 B");
    expect(formatNullableBytes(1024)).toBe("1.0 KB");
    expect(formatNullableBytes(1024 ** 4)).toBe("1.0 TB");
    expect(formatNullableBytes(Number.NaN)).toBe("—");
    expect(formatNullableBytes(null, "N/A")).toBe("N/A");
  });

  it("formatPercentValue：0–100 数值两位以下百分数，缺失显示 fallback", () => {
    expect(formatPercentValue(null)).toBe("—");
    expect(formatPercentValue(undefined)).toBe("—");
    expect(formatPercentValue(Number.NaN)).toBe("—");
    expect(formatPercentValue(60)).toBe("60.0%");
    expect(formatPercentValue(12.34, 1)).toBe("12.3%");
    expect(formatPercentValue(12.34, 2)).toBe("12.34%");
    expect(formatPercentValue(null, 1, "N/A")).toBe("N/A");
  });

  it("formatLatencyMs：缺失显示 fallback，亚毫秒显示 <1 ms，其余取整并分组", () => {
    expect(formatLatencyMs(null)).toBe("—");
    expect(formatLatencyMs(undefined)).toBe("—");
    expect(formatLatencyMs(-1)).toBe("—");
    expect(formatLatencyMs(Number.NaN)).toBe("—");
    expect(formatLatencyMs(0)).toBe("<1 ms");
    expect(formatLatencyMs(0.4)).toBe("<1 ms");
    expect(formatLatencyMs(4.2)).toBe("4 ms");
    expect(formatLatencyMs(1520)).toBe("1,520 ms");
  });
});

describe("computeDelta 环比", () => {
  it("相等为 flat 且比例 0", () => {
    expect(computeDelta(5, 5)).toEqual({ direction: "flat", ratio: 0, current: 5, previous: 5 });
    expect(computeDelta(0, 0)).toEqual({ direction: "flat", ratio: 0, current: 0, previous: 0 });
  });

  it("上一周期为 0 且本期大于 0：纯新增，ratio 为 null", () => {
    expect(computeDelta(3, 0)).toEqual({ direction: "up", ratio: null, current: 3, previous: 0 });
  });

  it("上升 / 下降的比例绝对值", () => {
    expect(computeDelta(3, 2)).toEqual({ direction: "up", ratio: 0.5, current: 3, previous: 2 });
    expect(computeDelta(2, 4)).toEqual({ direction: "down", ratio: 0.5, current: 2, previous: 4 });
    expect(computeDelta(0, 5)).toEqual({ direction: "down", ratio: 1, current: 0, previous: 5 });
  });
});

describe("标识与数字格式化", () => {
  it("shortTaskId：超过 8 字符截断并加省略号", () => {
    expect(shortTaskId("12345678")).toBe("12345678");
    expect(shortTaskId("123456789")).toBe("12345678…");
    expect(shortTaskId("")).toBe("");
  });

  it("formatDayLabel：YYYY-MM-DD → MM-DD", () => {
    expect(formatDayLabel("2026-12-17")).toBe("12-17");
    expect(formatDayLabel("abc")).toBe("abc");
  });

  it("formatCount：千分位数字文本", () => {
    expect(formatCount(1234567)).toBe((1234567).toLocaleString());
  });

  it("formatTaskDuration：缺少任一时间或非法时返回 fallback，按区间选单位且单位文案随语言", () => {
    const tZh = i18n.getFixedT("zh");
    const tEn = i18n.getFixedT("en");
    expect(formatTaskDuration(null, "2026-12-17T08:00:10.000Z", tZh)).toBe("—");
    expect(formatTaskDuration("2026-12-17T08:00:00.000Z", null, tZh)).toBe("—");
    expect(formatTaskDuration(null, null, tZh, "")).toBe("");
    expect(formatTaskDuration("not-a-date", "2026-12-17T08:00:10.000Z", tZh)).toBe("—");
    expect(
      formatTaskDuration("2026-12-17T08:00:10.000Z", "2026-12-17T08:00:00.000Z", tZh),
    ).toBe("0 ms");
    expect(
      formatTaskDuration("2026-12-17T08:00:00.000Z", "2026-12-17T08:00:00.450Z", tZh),
    ).toBe("450 ms");
    expect(
      formatTaskDuration("2026-12-17T08:00:00.000Z", "2026-12-17T08:00:12.340Z", tZh),
    ).toBe("12.3 s");
    expect(
      formatTaskDuration("2026-12-17T08:00:00.000Z", "2026-12-17T08:02:05.000Z", tZh),
    ).toBe("2 分 5 秒");
    expect(
      formatTaskDuration("2026-12-17T08:00:00.000Z", "2026-12-17T10:03:59.000Z", tZh),
    ).toBe("2 小时 3 分");
    expect(
      formatTaskDuration("2026-12-17T08:00:00.000Z", "2026-12-17T08:02:05.000Z", tEn),
    ).toBe("2m 5s");
    expect(
      formatTaskDuration("2026-12-17T08:00:00.000Z", "2026-12-17T10:03:59.000Z", tEn),
    ).toBe("2h 3m");
  });

  it("parseFiniteNumber：空文本与非数值返回 null，数值文本返回有限数值", () => {
    expect(parseFiniteNumber("1440")).toBe(1440);
    expect(parseFiniteNumber(" 0.5 ")).toBe(0.5);
    expect(parseFiniteNumber("-2")).toBe(-2);
    expect(parseFiniteNumber("")).toBeNull();
    expect(parseFiniteNumber("abc")).toBeNull();
    expect(parseFiniteNumber("Infinity")).toBeNull();
  });
});

/**
 * Agent 角色入口定位纯函数：边界钳制、损坏偏好回退与默认右下角位置。
 */
import { describe, expect, it } from "vitest";

import {
  AGENT_LAUNCHER_MARGIN,
  clampAgentLauncherPosition,
  DEFAULT_AGENT_LAUNCHER_POSITION,
  parseAgentLauncherPosition,
} from "@/features/canvas/agent/launcher-position";

const bounds = { width: 1200, height: 800 };
const size = { width: 76, height: 140 };

describe("clampAgentLauncherPosition", () => {
  it("默认位置在常见视口内保持不变", () => {
    expect(clampAgentLauncherPosition(DEFAULT_AGENT_LAUNCHER_POSITION, bounds, size))
      .toEqual(DEFAULT_AGENT_LAUNCHER_POSITION);
  });

  it("拖出右缘 / 下缘时保留最小边距", () => {
    expect(clampAgentLauncherPosition({ right: -200, bottom: -300 }, bounds, size))
      .toEqual({ right: AGENT_LAUNCHER_MARGIN, bottom: AGENT_LAUNCHER_MARGIN });
  });

  it("拖出左缘 / 上缘时按容器与元素尺寸钳制", () => {
    expect(clampAgentLauncherPosition({ right: 5000, bottom: 5000 }, bounds, size))
      .toEqual({ right: 1200 - 76 - AGENT_LAUNCHER_MARGIN, bottom: 800 - 140 - AGENT_LAUNCHER_MARGIN });
  });

  it("容器比元素还小时不产生负坐标，元素仍贴齐左上可见区", () => {
    expect(clampAgentLauncherPosition({ right: 10, bottom: 10 }, { width: 40, height: 80 }, size))
      .toEqual({ right: 0, bottom: 0 });
  });
});

describe("parseAgentLauncherPosition", () => {
  it("解析合法持久化值", () => {
    expect(parseAgentLauncherPosition('{"right":40,"bottom":60}')).toEqual({ right: 40, bottom: 60 });
  });

  it("空值、坏 JSON、非有限数值与非对象一律视为无记录", () => {
    expect(parseAgentLauncherPosition(null)).toBeNull();
    expect(parseAgentLauncherPosition("not-json")).toBeNull();
    expect(parseAgentLauncherPosition("null")).toBeNull();
    expect(parseAgentLauncherPosition("[1,2]")).toBeNull();
    expect(parseAgentLauncherPosition('{"right":"40","bottom":60}')).toBeNull();
    expect(parseAgentLauncherPosition('{"right":40}')).toBeNull();
  });
});

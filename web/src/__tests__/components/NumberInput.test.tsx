// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { NumberInput } from "@/components/ui/number-input";

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));

afterEach(cleanup);

// jsdom 未实现 PointerEvent；Testing Library 回退到 Event 会丢失 clientX/button。
// 用同名 MouseEvent 派发 pointer 事件，让指针拖拽用例携带真实坐标。
function firePointer(
  target: Document | Element,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  init: { clientX?: number; button?: number } = {},
) {
  fireEvent(target, new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX ?? 0,
    button: init.button ?? 0,
  }));
}

describe("NumberInput", () => {
  it("emits numbers while preserving an empty editing state", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(12);
      return <NumberInput aria-label="Amount" value={value} onChange={(next) => { onChange(next); setValue(next); }} controls={false} />;
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "13.5" } });
    expect(onChange).toHaveBeenLastCalledWith(13.5);
    expect(input.value).toBe("13.5");

    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe("");
  });

  it("steps values and clamps them to the configured range", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(1);
      return <NumberInput aria-label="Amount" value={value} min={0} max={1.2} step={0.1} onChange={(next) => { onChange(next); setValue(next); }} />;
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "common.increaseValue" }));
    expect(onChange).toHaveBeenLastCalledWith(1.1);
    fireEvent.click(screen.getByRole("button", { name: "common.increaseValue" }));
    expect(onChange).toHaveBeenLastCalledWith(1.2);
    fireEvent.click(screen.getByRole("button", { name: "common.increaseValue" }));
    expect(onChange).toHaveBeenLastCalledWith(1.2);
  });

  it("supports suffix, semantic variants, and Enter handling", () => {
    const onPressEnter = vi.fn();
    render(
      <NumberInput
        aria-label="Amount"
        value={2}
        suffix="x"
        controls={false}
        onPressEnter={onPressEnter}
      />,
    );
    const input = screen.getByRole("spinbutton");

    fireEvent.keyDown(input, { key: "Enter" });

    expect(screen.getByText("x")).toBeInTheDocument();
    expect(input).toHaveAttribute("data-slot", "input-group-control");
    expect(input).toHaveClass("h-9", "rounded-none", "border-0");
    expect(onPressEnter).toHaveBeenCalledOnce();
  });

  // 回归：`type="number"` 在 "1." 部分小数状态下 .value 读数为空（badInput），
  // 受控回写会在下一次键入时把可见文本抹掉（变速面板数字被"吃掉"的根因）。
  // 修复后组件以 text + 聚焦期草稿工作：键入原文全程可见，失焦才归一化。
  it("keeps the typed draft visible through partial decimals and normalizes on blur", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(1.66);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          min={0.1}
          max={4}
          step={0.05}
          onChange={(next) => { onChange(next); setValue(next); }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    expect(input.value).toBe("1.66");

    fireEvent.change(input, { target: { value: "1" } });
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(input.value).toBe("1");

    fireEvent.change(input, { target: { value: "1." } });
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(input.value).toBe("1.");

    fireEvent.change(input, { target: { value: "1.0" } });
    expect(onChange).toHaveBeenLastCalledWith(1);
    expect(input.value).toBe("1.0");

    fireEvent.change(input, { target: { value: "1.05" } });
    expect(onChange).toHaveBeenLastCalledWith(1.05);
    expect(input.value).toBe("1.05");

    fireEvent.blur(input);
    expect(input.value).toBe("1.05");
  });

  it("does not erase non-numeric text while typing; normalizes on blur", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(2);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          controls={false}
          onChange={(next) => { onChange(next); setValue(next); }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "abc" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe("abc");

    fireEvent.blur(input);
    expect(input.value).toBe("");
  });

  it("follows external value changes while focused", () => {
    function Harness() {
      const [value, setValue] = useState<number | null>(1);
      return (
        <>
          <NumberInput aria-label="Amount" value={value} onChange={setValue} />
          <button type="button" onClick={() => setValue(2.5)}>external</button>
        </>
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1." } });
    expect(input.value).toBe("1.");

    // 聚焦期间外部改值（联动滑杆等）→ 草稿放弃，跟随外部值
    fireEvent.click(screen.getByRole("button", { name: "external" }));
    expect(input.value).toBe("2.5");

    // 属主采纳本次上报后立刻外部改值（同一事件循环）→ 不能把外部值误判为归一化回写
    fireEvent.change(input, { target: { value: "3" } });
    expect(input.value).toBe("3");
    fireEvent.click(screen.getByRole("button", { name: "external" }));
    expect(input.value).toBe("2.5");
  });

  it("clears the owner-response wait when the owner ignores an emission", () => {
    function Harness() {
      const [value, setValue] = useState<number | null>(1);
      return (
        <>
          <NumberInput aria-label="Amount" value={value} controls={false} onChange={() => undefined} />
          <button type="button" onClick={() => setValue(3)}>external</button>
        </>
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "5" } });
    expect(input.value).toBe("5");
    fireEvent.click(screen.getByRole("button", { name: "external" }));
    expect(input.value).toBe("3");
  });

  it("keeps the typed draft when the owner normalizes the emitted value (clamp)", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(5);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          min={0}
          max={10}
          onChange={(next) => {
            onChange(next);
            setValue(next === null ? null : Math.min(Math.max(next, 0), 10));
          }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "15" } });
    expect(onChange).toHaveBeenLastCalledWith(15);
    // 属主夹取回写 10 属于本次上报的归一化，不得抹掉正在输入的 "15"
    expect(input.value).toBe("15");

    fireEvent.blur(input);
    expect(input.value).toBe("10");
  });

  it("keeps non-numeric draft while the owner falls back to a default", async () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(2);
      return (
        <>
          <NumberInput
            aria-label="Amount"
            value={value}
            controls={false}
            onChange={(next) => {
              onChange(next);
              setValue(next ?? 7);
            }}
          />
          <button type="button" onClick={() => setValue(9)}>external</button>
        </>
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "abc" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
    expect(input.value).toBe("abc");

    fireEvent.blur(input);
    expect(input.value).toBe("7");

    fireEvent.change(input, { target: { value: "x" } });
    expect(input.value).toBe("x");
    await Promise.resolve();
    fireEvent.click(screen.getByRole("button", { name: "external" }));
    expect(input.value).toBe("9");
  });

  it("selects the whole value on focus when requested", () => {
    render(
      <NumberInput
        aria-label="Amount"
        value={12}
        controls={false}
        selectOnFocus
      />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    input.focus();
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe(input.value.length);
  });

  it("steps with ArrowUp / ArrowDown, clamped to the configured range", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(1);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          min={0.1}
          max={1.2}
          step={0.05}
          onChange={(next) => { onChange(next); setValue(next); }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith(1.05);
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith(1.1);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(onChange).toHaveBeenLastCalledWith(1.05);
    expect(input.value).toBe("1.05");
  });

  it("steps from the visible draft before the owner commits it", () => {
    const onChange = vi.fn();
    render(
      <NumberInput
        aria-label="Amount"
        value={1}
        step={0.5}
        onChange={onChange}
      />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "3" } });
    expect(onChange).toHaveBeenLastCalledWith(3);
    onChange.mockClear();

    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(onChange).toHaveBeenLastCalledWith(3.5);

    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(onChange).toHaveBeenLastCalledWith(3);
  });

  // precision：键入小数位超限直接截断（与 step / 属主 clamp 精度对齐，避免失焦跳变）
  it("truncates typed decimals beyond the configured precision", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(1);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          min={0.1}
          max={4}
          step={0.05}
          precision={2}
          onChange={(next) => { onChange(next); setValue(next); }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "1.055" } });
    expect(input.value).toBe("1.05");
    expect(onChange).toHaveBeenLastCalledWith(1.05);

    fireEvent.change(input, { target: { value: "1." } });
    expect(input.value).toBe("1.");
    expect(onChange).toHaveBeenLastCalledWith(1);

    fireEvent.change(input, { target: { value: "1.05" } });
    expect(input.value).toBe("1.05");
    expect(onChange).toHaveBeenLastCalledWith(1.05);

    fireEvent.blur(input);
    expect(input.value).toBe("1.05");
  });

  it("truncates to integer when precision is 0", () => {
    const onChange = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(12);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          precision={0}
          onChange={(next) => { onChange(next); setValue(next); }}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "12.9" } });
    expect(input.value).toBe("12");
    expect(onChange).toHaveBeenLastCalledWith(12);

    fireEvent.change(input, { target: { value: "13." } });
    expect(input.value).toBe("13.");
    expect(onChange).toHaveBeenLastCalledWith(13);
  });

  it("drags from the left handle and emits one commit on release", () => {
    const onScrub = vi.fn();
    const onScrubEnd = vi.fn();
    const onScrubCancel = vi.fn();
    function Harness() {
      const [value, setValue] = useState<number | null>(10);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          min={0}
          max={100}
          step={1}
          controls={false}
          scrubHandle={<span>X</span>}
          scrubLabel="Scrub amount"
          onScrub={onScrub}
          onScrubEnd={(next) => { onScrubEnd(next); setValue(next); }}
          onScrubCancel={onScrubCancel}
          onChange={setValue}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const handle = screen.getByRole("button", { name: "Scrub amount" });

    firePointer(handle, "pointerdown", { button: 0, clientX: 50 });
    firePointer(document, "pointermove", { clientX: 55 });
    expect(onScrub).toHaveBeenLastCalledWith(15);
    expect(input.value).toBe("15");

    firePointer(document, "pointermove", { clientX: 60 });
    expect(onScrub).toHaveBeenLastCalledWith(20);
    firePointer(document, "pointerup");

    expect(onScrubEnd).toHaveBeenCalledOnce();
    expect(onScrubEnd).toHaveBeenCalledWith(20);
    expect(onScrubCancel).not.toHaveBeenCalled();
  });

  it("cancels a drag without committing", () => {
    const onScrub = vi.fn();
    const onScrubEnd = vi.fn();
    const onScrubCancel = vi.fn();
    render(
      <NumberInput
        aria-label="Amount"
        value={10}
        controls={false}
        scrubHandle="X"
        scrubLabel="Scrub amount"
        onScrub={onScrub}
        onScrubEnd={onScrubEnd}
        onScrubCancel={onScrubCancel}
      />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const handle = screen.getByRole("button", { name: "Scrub amount" });

    firePointer(handle, "pointerdown", { button: 0, clientX: 50 });
    firePointer(document, "pointermove", { clientX: 65 });
    expect(input.value).toBe("25");
    firePointer(document, "pointercancel");

    expect(onScrubCancel).toHaveBeenCalledOnce();
    expect(onScrubEnd).not.toHaveBeenCalled();
    expect(input.value).toBe("10");
  });

  it("shows a reset button for non-default values and hides it at the default", () => {
    const onResetValue = vi.fn();
    function Harness() {
      const [value, setValue] = useState(5);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          controls={false}
          isDefault={value === 0}
          onResetValue={() => { onResetValue(); setValue(0); }}
          resetLabel="Reset amount"
        />
      );
    }
    render(<Harness />);

    fireEvent.click(screen.getByRole("button", { name: "Reset amount" }));
    expect(onResetValue).toHaveBeenCalledOnce();
    expect(screen.queryByRole("button", { name: "Reset amount" })).toBeNull();
  });

  it("commits on blur and Escape cancels without committing", () => {
    const onCommit = vi.fn();
    const onDraftCancel = vi.fn();
    function Harness() {
      return (
        <NumberInput
          aria-label="Amount"
          value={5}
          controls={false}
          onChange={() => undefined}
          onCommit={onCommit}
          onDraftCancel={onDraftCancel}
        />
      );
    }
    render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "9" } });
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(9);

    input.focus();
    fireEvent.change(input, { target: { value: "12" } });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onDraftCancel).toHaveBeenCalledOnce();
    expect(onCommit).toHaveBeenCalledOnce();
    expect(input.value).toBe("5");
  });

  it("reports raw draft text on typing and stepping without firing on blur or cancel", () => {
    const onDraftChange = vi.fn();
    const onCommit = vi.fn();
    const onDraftCancel = vi.fn();
    render(
      <NumberInput
        aria-label="Amount"
        value={5}
        controls
        onChange={() => undefined}
        onDraftChange={onDraftChange}
        onCommit={onCommit}
        onDraftCancel={onDraftCancel}
      />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    fireEvent.change(input, { target: { value: "007" } });
    expect(onDraftChange).toHaveBeenLastCalledWith("007");
    fireEvent.blur(input);
    expect(onCommit).toHaveBeenLastCalledWith(7);
    expect(onDraftChange).toHaveBeenCalledTimes(1);

    input.focus();
    fireEvent.change(input, { target: { value: "abc" } });
    expect(onDraftChange).toHaveBeenLastCalledWith("abc");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(onDraftChange).toHaveBeenLastCalledWith("1");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onDraftCancel).toHaveBeenCalledOnce();
    expect(onDraftChange).toHaveBeenLastCalledWith("1");
    expect(onDraftChange).toHaveBeenCalledTimes(3);
  });

  it("cancels an uncommitted draft when the control becomes disabled", () => {
    const onCommit = vi.fn();
    const onDraftCancel = vi.fn();
    function Harness({ disabled }: { disabled: boolean }) {
      return (
        <NumberInput
          aria-label="Amount"
          value={5}
          controls={false}
          disabled={disabled}
          onChange={() => undefined}
          onCommit={onCommit}
          onDraftCancel={onDraftCancel}
        />
      );
    }
    const view = render(<Harness disabled={false} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;

    input.focus();
    fireEvent.change(input, { target: { value: "7" } });
    view.rerender(<Harness disabled />);

    expect(onDraftCancel).toHaveBeenCalledOnce();
    expect(onCommit).not.toHaveBeenCalled();
    expect(input.value).toBe("5");
  });
});

describe("NumberInput compact", () => {
  it("renders the borderless compact box with the unit inside and no full-size extras", () => {
    const { container } = render(
      <NumberInput
        aria-label="Angle"
        variant="compact"
        value={45}
        suffix="°"
        controls
        scrubHandle={<span>X</span>}
        onResetValue={() => undefined}
      />,
    );
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const group = container.querySelector('[data-slot="input-group"]') as HTMLElement;

    expect(group).toHaveAttribute("data-variant", "compact");
    expect(group).toHaveClass("h-7", "border-0", "bg-transparent", "dark:bg-control-surface", "shadow-none");
    expect(group.className).toContain("[&>input]:text-xs");
    expect(input.value).toBe("45");
    expect(screen.getByText("°")).toBeInTheDocument();
    // 紧凑形态不渲染步进、拖拽手柄与重置
    expect(screen.queryByRole("button", { name: "common.increaseValue" })).toBeNull();
    expect(screen.queryByRole("button", { name: "common.dragToAdjust" })).toBeNull();
    expect(screen.queryByRole("button", { name: "common.resetToDefault" })).toBeNull();
  });

  it("shows a visible keyboard focus ring instead of the borderless ring-0", () => {
    const { container } = render(
      <NumberInput aria-label="Angle" variant="compact" value={45} />,
    );
    const group = container.querySelector('[data-slot="input-group"]') as HTMLElement;

    expect(group).toHaveClass(
      "has-[[data-slot=input-group-control]:focus-visible]:ring-1",
      "has-[[data-slot=input-group-control]:focus-visible]:ring-ring/30",
    );
    // 无边框形态必须用可见 ring 替代 InputGroup 基类的 ring-0
    expect(group).not.toHaveClass(
      "has-[[data-slot=input-group-control]:focus-visible]:ring-0",
    );
  });

  it("steps on wheel only while focused and clamps to the range", () => {
    function Harness() {
      const [value, setValue] = useState<number | null>(10);
      return (
        <NumberInput
          aria-label="Amount"
          variant="compact"
          value={value}
          min={0}
          max={20}
          step={2}
          onChange={setValue}
        />
      );
    }
    const { container } = render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const group = container.querySelector('[data-slot="input-group"]') as HTMLElement;

    // 未聚焦：不响应滚轮，事件也不被吞掉
    const cold = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    fireEvent(group, cold);
    expect(cold.defaultPrevented).toBe(false);
    expect(input.value).toBe("10");

    input.focus();
    const up = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    fireEvent(group, up);
    expect(up.defaultPrevented).toBe(true);
    expect(input.value).toBe("12");

    const down = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: 100 });
    fireEvent(group, down);
    expect(input.value).toBe("10");

    // 到上界后继续滚轮：吞掉滚动但不产生变更
    fireEvent.change(input, { target: { value: "20" } });
    const atMax = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    fireEvent(group, atMax);
    expect(atMax.defaultPrevented).toBe(true);
    expect(input.value).toBe("20");
  });

  it("keeps the default variant off the wheel unless enabled", () => {
    function Harness() {
      const [value, setValue] = useState<number | null>(10);
      return (
        <NumberInput
          aria-label="Amount"
          value={value}
          min={0}
          max={20}
          step={2}
          controls={false}
          onChange={setValue}
        />
      );
    }
    const { container } = render(<Harness />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const group = container.querySelector('[data-slot="input-group"]') as HTMLElement;

    input.focus();
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    fireEvent(group, wheel);
    expect(wheel.defaultPrevented).toBe(false);
    expect(input.value).toBe("10");
  });
});

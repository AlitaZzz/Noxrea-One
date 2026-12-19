// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import ParamFields, { type ParamFieldView, ParamSummary } from "@/components/ui/ParamFields";

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));

afterEach(cleanup);

const fields: ParamFieldView[] = [{
  name: "mode", type: "segmented", label: "Mode",
  options: [{ value: "first", label: "First" }, { value: "second", label: "Second" }],
  formatValue: (value) => `Selected ${value}`,
}];

const clarityField: ParamFieldView = {
  name: "clarity", type: "select", label: "Clarity",
  options: [{ value: "standard", label: "Standard" }, { value: "high", label: "High" }],
  formatValue: (value) => String(value),
};

const secondsField: ParamFieldView = {
  name: "seconds", type: "slider", label: "Duration",
  min: 1, max: 15, step: 1, unit: "s",
  formatValue: (value) => `${value}s`,
};

describe("generic parameter rendering", () => {
  it("renders caller-provided labels and emits the original option value", () => {
    const onChange = vi.fn();
    render(<ParamFields fields={fields} values={{ mode: "first" }} onChange={onChange} />);
    const group = screen.getByRole("radiogroup");
    expect(group).toHaveAttribute("data-spacing", "2");
    expect(group).toHaveStyle({ "--gap": "2" });
    expect(group).toHaveStyle({ "grid-template-columns": "repeat(2, minmax(0, 1fr))" });
    expect(screen.getByRole("radio", { name: "First" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("radio", { name: "Second" }));
    expect(onChange).toHaveBeenCalledWith("mode", "second");
  });

  it("uses the caller's summary formatter and preserves false and zero values", () => {
    const view = (name: string): ParamFieldView => ({ ...fields[0], name, formatValue: (value) => `${name}=${value}` });
    const { container } = render(<ParamSummary fields={[view("zero"), view("off"), view("missing")]} values={{ zero: 0, off: false }} />);
    expect(container.textContent).toBe("zero=0 · off=false");
  });

  it("does not create invalid grid tracks for a field without options", () => {
    const { container } = render(<ParamFields fields={[{ ...fields[0], options: [] }]} values={{}} onChange={vi.fn()} />);
    expect(container.querySelector("button")).toBeNull();
    expect(container.innerHTML).not.toContain("repeat(0");
  });

  it("renders a short clarity select as a spaced ToggleGroup", () => {
    render(<ParamFields fields={[clarityField]} values={{ clarity: "standard" }} onChange={vi.fn()} />);
    const group = screen.getByRole("radiogroup");
    expect(group).toHaveAttribute("data-spacing", "2");
    expect(group).toHaveStyle({ "--gap": "2" });
    expect(group).toHaveStyle({ "grid-template-columns": "repeat(2, minmax(0, 1fr))" });
    expect(screen.getByRole("radio", { name: "Standard" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("renders slider fields with the shared compact input and the unit inside", () => {
    const onChange = vi.fn();
    render(<ParamFields fields={[secondsField]} values={{ seconds: 5 }} onChange={onChange} />);
    const input = screen.getByRole("spinbutton") as HTMLInputElement;
    const group = input.closest('[data-slot="input-group"]');

    expect(input.value).toBe("5");
    expect(group).toHaveAttribute("data-variant", "compact");
    expect(group).toHaveClass("min-w-12");
    expect(screen.getByText("s")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "common.increaseValue" })).toBeNull();

    // 聚焦后滚轮步进，与面板内的同类字段一致
    act(() => input.focus());
    const wheel = new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100 });
    fireEvent(input, wheel);
    expect(wheel.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledWith("seconds", 6);
  });

  it("keeps longer select lists as a Select", () => {
    const field: ParamFieldView = {
      ...clarityField,
      options: ["One", "Two", "Three", "Four", "Five"].map((label) => ({ value: label, label })),
    };
    render(<ParamFields fields={[field]} values={{ clarity: "One" }} onChange={vi.fn()} />);
    expect(screen.getByRole("combobox")).toBeInTheDocument();
    expect(screen.queryByRole("group")).toBeNull();
  });
});

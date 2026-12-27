// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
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

  it("renders auto ratio inside the ratio grid with the same tile style and an approximate-ratio icon", () => {
    const onChange = vi.fn();
    const ratioField: ParamFieldView = {
      name: "ratio", type: "ratio", label: "Ratio",
      options: [
        { value: "auto", label: "Auto", ratioIcon: "auto", description: "Size is determined by the model" },
        ...["1:1", "3:2", "2:3", "4:3", "3:4", "16:9", "9:16"].map((value) => {
          const [width, height] = value.split(":").map(Number);
          return { value, label: value, aspectRatio: { width, height } };
        }),
      ],
      formatValue: (value) => (value === "auto" ? "Auto" : String(value)),
    };
    const { rerender } = render(<ParamFields fields={[ratioField]} values={{ ratio: "16:9" }} onChange={onChange} />);

    const groups = screen.getAllByRole("radiogroup");
    expect(groups).toHaveLength(1);
    expect(groups[0]).toHaveStyle({ "grid-template-columns": "repeat(5, minmax(0, 1fr))" });
    const autoRadio = within(groups[0]).getByRole("radio", { name: "Auto" });
    const ratioRadio = within(groups[0]).getByRole("radio", { name: "16:9" });
    expect(autoRadio.className).toBe(ratioRadio.className);
    expect(autoRadio).toHaveClass("min-h-12", "flex-col", "gap-1");
    expect(autoRadio.querySelector("svg")).not.toBeNull();
    expect(autoRadio.querySelector("span[style]")).toBeNull();
    expect(ratioRadio.querySelector("span[style]")).not.toBeNull();
    expect(ratioRadio).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByText("Size is determined by the model")).toBeNull();

    fireEvent.click(autoRadio);
    expect(onChange).toHaveBeenCalledWith("ratio", "auto");

    rerender(<ParamFields fields={[ratioField]} values={{ ratio: "auto" }} onChange={onChange} />);
    expect(screen.getByRole("radio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "16:9" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText("Size is determined by the model")).toBeInTheDocument();
    expect(screen.getAllByRole("radiogroup")).toHaveLength(1);
    expect(screen.getByRole("radiogroup")).toHaveStyle({ "grid-template-columns": "repeat(5, minmax(0, 1fr))" });
  });

  it("renders segmented resolution views as ToggleGroup regardless of option count", () => {
    const resolutionField: ParamFieldView = {
      name: "resolution",
      type: "segmented",
      label: "清晰度",
      options: ["1k", "2k", "4k", "8k", "16k"].map((value) => ({ value, label: value })),
      formatValue: (value) => String(value),
    };
    render(<ParamFields fields={[resolutionField]} values={{ resolution: "1k" }} onChange={vi.fn()} />);
    expect(screen.getByRole("radiogroup")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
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

  it("renders single-line text fields as an Input and emits strings including empty values and spaces", () => {
    const onChange = vi.fn();
    const textField: ParamFieldView = {
      name: "suffix",
      type: "text",
      label: "后缀",
      maxLength: 12,
      defaultValue: "默认",
      formatValue: (value) => String(value),
    };
    render(<ParamFields fields={[textField]} values={{ suffix: "abc" }} onChange={onChange} />);
    const input = screen.getByRole("textbox", { name: "后缀" }) as HTMLInputElement;
    expect(input.tagName).toBe("INPUT");
    expect(input).toHaveAttribute("type", "text");
    expect(input).toHaveAttribute("maxlength", "12");
    expect(input.value).toBe("abc");

    fireEvent.change(input, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith("suffix", "");
    fireEvent.change(input, { target: { value: " a b " } });
    expect(onChange).toHaveBeenLastCalledWith("suffix", " a b ");
  });

  it("renders textarea fields as a three-row Textarea and falls back to the default when value is not a string", () => {
    const onChange = vi.fn();
    const textareaField: ParamFieldView = {
      name: "negativePrompt",
      type: "textarea",
      label: "负向提示",
      maxLength: 200,
      defaultValue: "无",
      formatValue: (value) => String(value),
    };
    const { rerender } = render(
      <ParamFields fields={[textareaField]} values={{ negativePrompt: "第一行\n第二行" }} onChange={onChange} />,
    );
    const textarea = screen.getByRole("textbox", { name: "负向提示" });
    expect(textarea.tagName).toBe("TEXTAREA");
    expect(textarea).toHaveAttribute("rows", "3");
    expect(textarea).toHaveAttribute("maxlength", "200");
    expect(textarea).toHaveValue("第一行\n第二行");

    fireEvent.change(textarea, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith("negativePrompt", "");

    rerender(<ParamFields fields={[textareaField]} values={{ negativePrompt: 42 }} onChange={onChange} />);
    expect(screen.getByRole("textbox", { name: "负向提示" })).toHaveValue("无");
  });
});

// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

afterEach(cleanup);

function Example() {
  return (
    <Accordion type="multiple" defaultValue={["content"]}>
      <AccordionItem value="content">
        <AccordionTrigger>Content</AccordionTrigger>
        <AccordionContent>Content body</AccordionContent>
      </AccordionItem>
      <AccordionItem value="typography">
        <AccordionTrigger>Typography</AccordionTrigger>
        <AccordionContent>Typography body</AccordionContent>
      </AccordionItem>
    </Accordion>
  );
}

describe("Accordion", () => {
  it("默认多开、aria-expanded 与收起后卸载内容", async () => {
    render(<Example />);

    const content = screen.getByRole("button", { name: "Content" });
    const typography = screen.getByRole("button", { name: "Typography" });
    expect(content).toHaveAttribute("aria-expanded", "true");
    expect(typography).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByText("Content body")).toBeTruthy();
    expect(screen.queryByText("Typography body")).toBeNull();

    fireEvent.click(typography);
    await waitFor(() => expect(screen.getByText("Typography body")).toBeTruthy());
    expect(content).toHaveAttribute("aria-expanded", "true");
    expect(typography).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(content);
    await waitFor(() => expect(screen.queryByText("Content body")).toBeNull());
    expect(screen.getByText("Typography body")).toBeTruthy();
    expect(content).toHaveAttribute("aria-expanded", "false");
  });

  it("受控值按数组回传，内容使用 Radix 高度动画类", async () => {
    const onValueChange = vi.fn();
    render(
      <Accordion type="multiple" value={["content"]} onValueChange={onValueChange}>
        <AccordionItem value="content">
          <AccordionTrigger>Content</AccordionTrigger>
          <AccordionContent>Content body</AccordionContent>
        </AccordionItem>
        <AccordionItem value="typography">
          <AccordionTrigger>Typography</AccordionTrigger>
          <AccordionContent>Typography body</AccordionContent>
        </AccordionItem>
      </Accordion>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Typography" }));
    await waitFor(() => expect(onValueChange).toHaveBeenCalledWith(["content", "typography"]));

    const content = document.querySelector('[data-slot="accordion-content"]');
    expect(content).toHaveClass("data-[state=open]:animate-accordion-down");
    expect(content).toHaveClass("data-[state=closed]:animate-accordion-up");
  });

  it("分区头支持方向键与 Home/End 移动焦点", async () => {
    render(<Example />);

    const content = screen.getByRole("button", { name: "Content" });
    const typography = screen.getByRole("button", { name: "Typography" });
    content.focus();
    fireEvent.keyDown(content, { key: "ArrowDown" });
    await waitFor(() => expect(typography).toHaveFocus());

    fireEvent.keyDown(typography, { key: "Home" });
    await waitFor(() => expect(content).toHaveFocus());

    fireEvent.keyDown(content, { key: "End" });
    await waitFor(() => expect(typography).toHaveFocus());
  });
});

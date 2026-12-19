// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Spinner } from "@/components/ui/spinner";

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));

afterEach(cleanup);

describe("Spinner", () => {
  it("uses the shadcn spinner contract", () => {
    render(<Spinner className="size-6 text-primary" />);
    const spinner = screen.getByRole("status");

    expect(spinner).toHaveAttribute("data-slot", "spinner");
    expect(spinner).toHaveAttribute("aria-label", "common.loading");
    expect(spinner).toHaveClass("size-6", "text-primary", "animate-spin");
  });
});

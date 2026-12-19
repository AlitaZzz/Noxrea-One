// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb";

vi.mock("react-i18next", () => import("@/__tests__/test-utils/react-i18next-mock"));

afterEach(cleanup);

describe("Breadcrumb", () => {
  it("exposes the shadcn breadcrumb semantics and theme classes", () => {
    render(
      <Breadcrumb>
        <BreadcrumbList>
          <BreadcrumbItem>
            <BreadcrumbLink href="/">Home</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage>Current</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>,
    );

    expect(screen.getByRole("navigation", { name: "common.breadcrumb" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Home" })).toHaveClass("transition-colors", "hover:text-foreground");
    expect(screen.getByText("Current")).toHaveAttribute("aria-current", "page");
    expect(document.querySelector('[data-slot="breadcrumb-separator"]')).toHaveAttribute("aria-hidden", "true");
  });
});

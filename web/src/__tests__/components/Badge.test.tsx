// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Badge } from "@/components/ui/badge";

afterEach(cleanup);

describe("Badge", () => {
  it("gives the secondary variant a soft border so it stays visible on cards", () => {
    render(<Badge variant="secondary">3</Badge>);
    const badge = screen.getByText("3");
    expect(badge).toHaveClass("bg-secondary", "border", "border-border/40");
  });
});

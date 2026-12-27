import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { SafeMarkdown, sanitizeMarkdownUrl } from "../safeMarkdown.js";

describe("SafeMarkdown", () => {
  it("renders headings, lists, inline code, fenced blocks, bold/italic, and safe links", () => {
    const md = [
      "# Heading One",
      "",
      "Use **hash map** and *single pass* with `O(n)` time.",
      "",
      "- Item A",
      "- Item B",
      "",
      "See [Docs](https://example.com/guide).",
      "",
      "```python",
      "print(42)",
      "```",
    ].join("\n");

    render(<SafeMarkdown content={md} />);

    expect(screen.getByText("Heading One")).toBeInTheDocument();
    expect(screen.getByText("hash map")).toBeInTheDocument();
    expect(screen.getByText("single pass")).toBeInTheDocument();
    expect(screen.getByText("O(n)")).toBeInTheDocument();
    expect(screen.getByText("Item A")).toBeInTheDocument();
    expect(screen.getByText("print(42)")).toBeInTheDocument();

    const link = screen.getByRole("link", { name: "Docs" });
    expect(link).toHaveAttribute("href", "https://example.com/guide");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("renders XSS vectors inertly without injecting script/img elements or unsafe links", () => {
    const xss = [
      '<script>alert("xss")</script>',
      "<img src=x onerror=alert(1)>",
      "[Click](javascript:alert(1))",
      "[Data](data:text/html,<script>alert(1)</script>)",
    ].join("\n\n");

    const { container } = render(<SafeMarkdown content={xss} />);
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelectorAll("a")).toHaveLength(0);
    expect(sanitizeMarkdownUrl("javascript:alert(1)")).toBeNull();
    expect(sanitizeMarkdownUrl("data:text/html,evil")).toBeNull();
    expect(sanitizeMarkdownUrl("https://pairprep.dev")).toBe("https://pairprep.dev/");
  });
});

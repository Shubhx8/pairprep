import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import fs from "node:fs";
import path from "node:path";
import LandingPage from "../landing.js";

describe("Landing Page v2 Static Contract (Option A)", () => {
  const htmlPath = path.resolve(__dirname, "../../../public/landing-page/index.html");

  it("renders same-origin /landing-page/index.html iframe with accessible title", () => {
    render(
      <BrowserRouter>
        <LandingPage />
      </BrowserRouter>
    );

    const frame = screen.getByTitle("PairPrep");
    expect(frame.tagName).toBe("IFRAME");
    expect(frame.getAttribute("src")).toBe("/landing-page/index.html");
  });

  it("contains zero occurrences of 'phase', 'roadmap', 'upcoming', or 'coming soon' in visible text", () => {
    const html = fs.readFileSync(htmlPath, "utf-8");
    const stripped = html
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<[^>]+>/g, " ");

    expect(stripped).not.toMatch(/\b(phase|phases|roadmap|upcoming|coming soon)\b/i);
  });

  it("contains zero email or password inputs inside the landing page HTML", () => {
    const html = fs.readFileSync(htmlPath, "utf-8");
    expect(html).not.toMatch(/type=["']password["']/i);
    expect(html).not.toMatch(/type=["']email["']/i);
  });

  it("routes Start CTAs to /login and Contact CTAs to /contact with target='_top'", () => {
    const html = fs.readFileSync(htmlPath, "utf-8");
    expect(
      (html.match(/href="\/login" target="_top"/g) ?? []).length
    ).toBeGreaterThanOrEqual(4);
    expect(
      (html.match(/href="\/contact" target="_top"/g) ?? []).length
    ).toBeGreaterThanOrEqual(4);
    expect(html).not.toMatch(/pairprep-starter/i);
  });
});

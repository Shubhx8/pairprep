import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";
import { BrowserRouter } from "react-router-dom";
import fs from "node:fs";
import path from "node:path";
import LandingPage from "../landing.js";

describe("Landing Page Origin Isolation & Privacy (Requirement 9)", () => {
  const fetchSpy = vi.fn();
  const originalFetch = window.fetch;

  beforeEach(() => {
    window.fetch = fetchSpy;
    fetchSpy.mockReset();
  });

  afterEach(() => {
    window.fetch = originalFetch;
  });

  it("renders ONLY the single same-origin /landing-page/index.html iframe with zero external requests", () => {
    const { container } = render(
      <BrowserRouter>
        <LandingPage />
      </BrowserRouter>
    );

    expect(fetchSpy).not.toHaveBeenCalled();

    const iframes = container.querySelectorAll("iframe");
    expect(iframes.length).toBe(1);
    expect(iframes[0]?.getAttribute("src")).toBe("/landing-page/index.html");

    const scripts = container.querySelectorAll("script");
    scripts.forEach((script) => {
      const src = script.getAttribute("src");
      if (src) expect(src.startsWith("/")).toBe(true);
    });
  });

  it("static scan: public/landing-page contains zero external asset/CDN URLs, lovable refs, or inline scripts", () => {
    const lpDir = path.resolve(__dirname, "../../../public/landing-page");
    const html = fs.readFileSync(path.join(lpDir, "index.html"), "utf-8");

    // Zero inline scripts (CSP script-src 'self')
    expect(html.match(/<script(?![^>]*\bsrc=)[^>]*>/gi) ?? []).toEqual([]);
    // Zero lovable / virtual asset / starter repo leftovers
    expect(html).not.toMatch(/lovable\.app|\/__l5e\/|pairprep-starter/i);
    // All <img> srcs are same-origin relative paths
    const imgSrcs = [...html.matchAll(/<img[^>]+src="([^"]+)"/gi)].map((m) => m[1] ?? "");
    expect(imgSrcs.length).toBeGreaterThan(0);
    for (const src of imgSrcs) {
      expect(src.startsWith("/landing-page/assets/")).toBe(true);
    }

    // CSS files contain zero external url(...) references
    const cssDir = path.join(lpDir, "css");
    const scanCss = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) scanCss(full);
        else if (entry.name.endsWith(".css")) {
          const content = fs.readFileSync(full, "utf-8");
          const urls = content.match(/url\(([^)]+)\)/gi) ?? [];
          expect(urls.filter((u) => /https?:\/\//i.test(u))).toEqual([]);
          expect(content).not.toMatch(/lovable\.app|\/__l5e\//i);
        }
      }
    };
    scanCss(cssDir);
  });

  it("static scan: marketing.css contains zero external URLs or remote CDN imports", () => {
    const cssPath = path.resolve(__dirname, "../marketing.css");
    const content = fs.readFileSync(cssPath, "utf-8");

    const urlMatches = content.match(/url\(([^)]+)\)/gi) || [];
    const externalUrls = urlMatches.filter((entry) => /https?:\/\//i.test(entry));
    expect(externalUrls).toEqual([]);

    const httpMatches = content.match(/https?:\/\/[^\s"')]+/gi) || [];
    expect(httpMatches).toEqual([]);
  });

  it("post-build scan: dist output files contain zero unauthorized external CDN or tracking URLs", () => {
    const distDir = path.resolve(__dirname, "../../../../dist");
    if (!fs.existsSync(distDir)) {
      return;
    }

    const getFiles = (dir: string): string[] => {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const files: string[] = [];
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) files.push(...getFiles(full));
        else if (/\.(html|css|js)$/i.test(entry.name)) files.push(full);
      }
      return files;
    };

    const files = getFiles(distDir);
    expect(files.length).toBeGreaterThan(0);

    const forbiddenDomains = [
      /fonts\.googleapis\.com/i,
      /fonts\.gstatic\.com/i,
      /cdnjs\.cloudflare\.com/i,
      /cdn\.jsdelivr\.net/i,
      /unpkg\.com/i,
      /google-analytics\.com/i,
      /googletagmanager\.com/i,
      /doubleclick\.net/i,
      /lovable\.app/i,
    ];

    const violations: { file: string; match: string }[] = [];
    for (const file of files) {
      const content = fs.readFileSync(file, "utf-8");
      for (const pattern of forbiddenDomains) {
        if (pattern.test(content)) {
          violations.push({ file: path.basename(file), match: pattern.toString() });
        }
      }
    }

    expect(violations).toEqual([]);
  });
});

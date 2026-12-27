import type { ReactNode } from "react";

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:"]);

/**
 * Validates Markdown link destinations strictly against an http:/https: allowlist.
 * Rejects javascript:, data:, vbscript:, relative traversal, and malformed URLs.
 */
export function sanitizeMarkdownUrl(rawHref: string): string | null {
  const trimmed = rawHref.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!SAFE_URL_PROTOCOLS.has(parsed.protocol)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

/**
 * Parses inline Markdown strictly into React elements (zero dangerouslySetInnerHTML,
 * zero innerHTML). Supports inline `code`, **bold**, *italic*, and [label](https://...).
 */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const tokenRe =
    /`([^`]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let tokenIdx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const key = `${keyPrefix}-${tokenIdx++}`;
    if (match[1] !== undefined) {
      nodes.push(
        <code
          key={key}
          className="rounded border border-border-subtle bg-surface-subtle px-1 py-0.5 font-mono text-[0.85em] text-text-primary"
        >
          {match[1]}
        </code>
      );
    } else if (match[2] !== undefined) {
      nodes.push(
        <strong key={key} className="font-semibold text-text-primary">
          {renderInline(match[2], key)}
        </strong>
      );
    } else if (match[3] !== undefined) {
      nodes.push(
        <em key={key} className="italic">
          {renderInline(match[3], key)}
        </em>
      );
    } else if (match[4] !== undefined && match[5] !== undefined) {
      const safeHref = sanitizeMarkdownUrl(match[5]);
      if (safeHref) {
        nodes.push(
          <a
            key={key}
            href={safeHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2 hover:text-primary-hover break-words focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            {match[4]}
          </a>
        );
      } else {
        // Render disallowed URL schemes inertly as plain text (never a clickable link)
        nodes.push(match[4]);
      }
    }

    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

export interface SafeMarkdownProps {
  content: string;
  className?: string;
}

/**
 * Zero-dependency, XSS-safe Markdown subset renderer returning strictly React JSX.
 * Supports headings (#..###), fenced code blocks (```), bullet & numbered lists,
 * blockquotes (>), paragraphs, inline code, bold, italic, and safe http/https links.
 * Raw HTML tags are always rendered as inert text by React escaping.
 */
export function SafeMarkdown({ content, className = "" }: SafeMarkdownProps) {
  const lines = content.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let blockIdx = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i]!.trim().startsWith("```")) {
        codeLines.push(lines[i]!);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push(
        <pre
          key={`b-${blockIdx++}`}
          data-lang={lang || undefined}
          className="overflow-x-auto rounded-lg border border-border-subtle bg-canvas p-3 font-mono text-xs leading-relaxed text-text-primary"
        >
          <code>{codeLines.join("\n")}</code>
        </pre>
      );
      continue;
    }

    // Headings (# .. ###)
    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const text = headingMatch[2]!;
      const key = `b-${blockIdx++}`;
      if (level === 1) {
        blocks.push(
          <h2
            key={key}
            className="text-base font-semibold tracking-tight text-text-primary pt-1"
          >
            {renderInline(text, key)}
          </h2>
        );
      } else if (level === 2) {
        blocks.push(
          <h3
            key={key}
            className="text-sm font-semibold tracking-tight text-text-primary pt-1"
          >
            {renderInline(text, key)}
          </h3>
        );
      } else {
        blocks.push(
          <h4
            key={key}
            className="text-xs font-semibold uppercase tracking-wide text-text-secondary pt-1"
          >
            {renderInline(text, key)}
          </h4>
        );
      }
      i++;
      continue;
    }

    // Blockquote
    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i]!.trim().startsWith(">")) {
        quoteLines.push(lines[i]!.trim().replace(/^>\s?/, ""));
        i++;
      }
      const key = `b-${blockIdx++}`;
      blocks.push(
        <blockquote
          key={key}
          className="border-l-2 border-primary/50 pl-3 py-0.5 text-text-secondary italic"
        >
          {renderInline(quoteLines.join(" "), key)}
        </blockquote>
      );
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^[-*+]\s+/, ""));
        i++;
      }
      const key = `b-${blockIdx++}`;
      blocks.push(
        <ul key={key} className="list-disc pl-5 space-y-1 text-text-secondary">
          {items.map((item, idx) => (
            <li key={`${key}-${idx}`} className="leading-relaxed">
              {renderInline(item, `${key}-${idx}`)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i]!.trim())) {
        items.push(lines[i]!.trim().replace(/^\d+\.\s+/, ""));
        i++;
      }
      const key = `b-${blockIdx++}`;
      blocks.push(
        <ol key={key} className="list-decimal pl-5 space-y-1 text-text-secondary">
          {items.map((item, idx) => (
            <li key={`${key}-${idx}`} className="leading-relaxed">
              {renderInline(item, `${key}-${idx}`)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Paragraph (coalesce consecutive non-block lines)
    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i]!.trim() !== "" &&
      !lines[i]!.trim().startsWith("```") &&
      !/^(#{1,3})\s+/.test(lines[i]!.trim()) &&
      !lines[i]!.trim().startsWith(">") &&
      !/^[-*+]\s+/.test(lines[i]!.trim()) &&
      !/^\d+\.\s+/.test(lines[i]!.trim())
    ) {
      paraLines.push(lines[i]!.trim());
      i++;
    }
    const key = `b-${blockIdx++}`;
    blocks.push(
      <p key={key} className="leading-relaxed text-text-secondary text-pretty">
        {renderInline(paraLines.join(" "), key)}
      </p>
    );
  }

  return (
    <div className={`space-y-3 text-sm break-words ${className}`.trim()}>{blocks}</div>
  );
}

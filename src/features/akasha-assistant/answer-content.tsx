import type { ReactNode } from "react";

type AnswerBlock =
  | { type: "paragraph" | "quote"; lines: string[] }
  | { type: "heading"; level: 2 | 3 | 4; text: string }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "code"; language: string; value: string }
  | { type: "rule" };

function tableCells(line: string): string[] {
  return line.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = tableCells(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{3,}:?$/.test(cell));
}

function listItem(line: string): { ordered: boolean; text: string } | null {
  const match = /^\s*(?:(\d+)[.)]|[-*+])\s+(.+)$/.exec(line);
  if (!match) return null;
  return { ordered: Boolean(match[1]), text: match[2] };
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index] ?? "";
  return /^\s*```/.test(line)
    || /^#{2,4}\s+/.test(line)
    || /^\s*>/.test(line)
    || /^\s*(?:---+|___+|\*\*\*+)\s*$/.test(line)
    || Boolean(listItem(line))
    || (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1]));
}

function parseBlocks(content: string): AnswerBlock[] {
  const lines = content.replace(/\r\n?/g, "\n").split("\n");
  const blocks: AnswerBlock[] = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    const trimmed = line.trim();
    if (!trimmed) {
      index += 1;
      continue;
    }

    if (/^\s*```/.test(line)) {
      const language = trimmed.slice(3).trim().slice(0, 24);
      const codeLines: string[] = [];
      index += 1;
      while (index < lines.length && !/^\s*```/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ type: "code", language, value: codeLines.join("\n") });
      continue;
    }

    const heading = /^(#{2,4})\s+(.+)$/.exec(trimmed);
    if (heading) {
      blocks.push({ type: "heading", level: Math.min(4, heading[1].length) as 2 | 3 | 4, text: heading[2] });
      index += 1;
      continue;
    }

    if (/^(?:---+|___+|\*\*\*+)\s*$/.test(trimmed)) {
      blocks.push({ type: "rule" });
      index += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (index < lines.length && lines[index].trim().startsWith(">")) {
        quoteLines.push(lines[index].trim().replace(/^>\s?/, ""));
        index += 1;
      }
      blocks.push({ type: "quote", lines: quoteLines });
      continue;
    }

    if (line.includes("|") && index + 1 < lines.length && isTableSeparator(lines[index + 1])) {
      const headers = tableCells(line);
      index += 2;
      const rows: string[][] = [];
      while (index < lines.length && lines[index].includes("|")) {
        rows.push(tableCells(lines[index]));
        index += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    const firstListItem = listItem(line);
    if (firstListItem) {
      const items: string[] = [];
      const ordered = firstListItem.ordered;
      while (index < lines.length) {
        const item = listItem(lines[index]);
        if (!item || item.ordered !== ordered) break;
        items.push(item.text);
        index += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paragraphLines: string[] = [];
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines, index)) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    if (!paragraphLines.length) {
      paragraphLines.push(lines[index]);
      index += 1;
    }
    blocks.push({ type: "paragraph", lines: paragraphLines });
  }

  return blocks;
}

function renderInline(value: string, keyPrefix: string): ReactNode[] {
  const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]]+\]\(https?:\/\/[^)\s]+\))/g;
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(value)) !== null) {
    if (match.index > cursor) nodes.push(value.slice(cursor, match.index));
    const token = match[0];
    if (token.startsWith("**")) {
      nodes.push(<strong key={`${keyPrefix}-${key++}`} className="font-semibold text-foreground">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith("`")) {
      nodes.push(<code key={`${keyPrefix}-${key++}`} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em]">{token.slice(1, -1)}</code>);
    } else if (token.startsWith("*")) {
      nodes.push(<em key={`${keyPrefix}-${key++}`}>{token.slice(1, -1)}</em>);
    } else {
      const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(token);
      if (link) {
        nodes.push(<a key={`${keyPrefix}-${key++}`} href={link[2]} target="_blank" rel="noreferrer noopener" className="font-medium text-primary underline underline-offset-2">{link[1]}</a>);
      } else {
        nodes.push(token);
      }
    }
    cursor = match.index + token.length;
  }
  if (cursor < value.length) nodes.push(value.slice(cursor));
  return nodes;
}

export function AssistantAnswerContent({ content }: { content: string }) {
  const blocks = parseBlocks(content);
  return (
    <div className="space-y-2.5 break-words text-[13px] leading-[1.7] text-foreground [&_p]:m-0 [&_ul]:my-1 [&_ol]:my-1">
      {blocks.map((block, index) => {
        const key = `answer-block-${index}`;
        if (block.type === "heading") {
          const className = block.level === 2
            ? "pt-1 text-base font-semibold tracking-tight"
            : block.level === 3
              ? "pt-1 text-sm font-semibold"
              : "pt-1 text-[13px] font-semibold";
          const children = renderInline(block.text, key);
          if (block.level === 2) return <h2 key={key} className={className}>{children}</h2>;
          if (block.level === 3) return <h3 key={key} className={className}>{children}</h3>;
          return <h4 key={key} className={className}>{children}</h4>;
        }
        if (block.type === "rule") return <hr key={key} className="border-border" />;
        if (block.type === "code") return (
          <div key={key} className="overflow-hidden rounded-lg border bg-muted/40">
            {block.language && <div className="border-b px-3 py-1 text-[10px] text-muted-foreground">{block.language}</div>}
            <pre className="overflow-x-auto p-3 text-xs leading-relaxed"><code>{block.value}</code></pre>
          </div>
        );
        if (block.type === "list") {
          const List = block.ordered ? "ol" : "ul";
          return <List key={key} className={block.ordered ? "ml-5 list-decimal space-y-1.5" : "ml-5 list-disc space-y-1.5"}>{block.items.map((item, itemIndex) => <li key={`${key}-${itemIndex}`} className="pl-0.5">{renderInline(item, `${key}-${itemIndex}`)}</li>)}</List>;
        }
        if (block.type === "table") return (
          <div key={key} className="overflow-x-auto rounded-lg border">
            <table className="w-full min-w-max border-collapse text-left text-xs">
              <thead className="bg-muted/60"><tr>{block.headers.map((cell, cellIndex) => <th key={`${key}-head-${cellIndex}`} className="px-3 py-2 font-semibold">{renderInline(cell, `${key}-head-${cellIndex}`)}</th>)}</tr></thead>
              <tbody>{block.rows.map((row, rowIndex) => <tr key={`${key}-row-${rowIndex}`} className="border-t">{block.headers.map((_, cellIndex) => <td key={`${key}-${rowIndex}-${cellIndex}`} className="px-3 py-2 align-top">{renderInline(row[cellIndex] ?? "", `${key}-${rowIndex}-${cellIndex}`)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        );
        if (block.type === "quote") return <blockquote key={key} className="border-l-2 border-primary/40 pl-3 text-muted-foreground">{block.lines.map((line, lineIndex) => <span key={`${key}-${lineIndex}`}>{renderInline(line, `${key}-${lineIndex}`)}{lineIndex < block.lines.length - 1 && <br />}</span>)}</blockquote>;
        return <p key={key}>{block.lines.map((line, lineIndex) => <span key={`${key}-${lineIndex}`}>{renderInline(line, `${key}-${lineIndex}`)}{lineIndex < block.lines.length - 1 && <br />}</span>)}</p>;
      })}
    </div>
  );
}

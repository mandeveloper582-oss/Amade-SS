import { useRef, useState } from "react";

const KEYWORD_PATTERN = /\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|default|async|await|try|catch|throw|extends|this|true|false|null|undefined|def|elif|in|not|and|or|pass|print|None|self|public|private|static|void|int|string|boolean)\b/;
const CODE_TOKEN_PATTERN = /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\/\*[\s\S]*?\*\/|\/\/[^\n]*|#[^\n]*|\b(?:const|let|var|function|return|if|else|for|while|class|new|import|from|export|default|async|await|try|catch|throw|extends|this|true|false|null|undefined|def|elif|in|not|and|or|pass|print|None|self|public|private|static|void|int|string|boolean)\b|\b\d+(?:\.\d+)?\b)/g;
const INLINE_PATTERN = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)|\[([^\]]+)\]\(([^)\s]+)(?:\s+"([^"]*)")?\)|\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`|\*([^*\n]+)\*|_([^_\n]+)_/g;

const safeUrl = (value, image = false) => {
  try {
    const url = new URL(value, "https://amade.invalid");
    if (url.protocol === "https:" || url.protocol === "http:") return value;
    if (!image && (url.protocol === "mailto:" || url.protocol === "tel:")) return value;
  } catch {
    return null;
  }
  return null;
};

function renderInline(value, keyPrefix) {
  const nodes = [];
  let cursor = 0;
  let match;
  INLINE_PATTERN.lastIndex = 0;

  while ((match = INLINE_PATTERN.exec(value)) !== null) {
    if (match.index > cursor) nodes.push(value.slice(cursor, match.index));
    const key = `${keyPrefix}-${match.index}`;

    if (match[1] !== undefined) {
      const src = safeUrl(match[2], true);
      nodes.push(src
        ? <img key={key} src={src} alt={match[1]} title={match[3]} loading="lazy" className="my-3 max-h-96 max-w-full rounded-lg object-contain" />
        : <span key={key}>{match[1]}</span>);
    } else if (match[4] !== undefined) {
      const href = safeUrl(match[5]);
      nodes.push(href
        ? <a key={key} href={href} title={match[6]} target="_blank" rel="noreferrer" className="font-semibold text-blue-700 underline dark:text-blue-300">{renderInline(match[4], key)}</a>
        : <span key={key}>{match[4]}</span>);
    } else if (match[7] !== undefined || match[8] !== undefined) {
      nodes.push(<strong key={key}>{match[7] ?? match[8]}</strong>);
    } else if (match[9] !== undefined) {
      nodes.push(<code key={key} className="rounded bg-slate-200 px-1 py-0.5 font-mono text-[0.9em] dark:bg-slate-800">{match[9]}</code>);
    } else {
      nodes.push(<em key={key}>{match[10] ?? match[11]}</em>);
    }

    cursor = INLINE_PATTERN.lastIndex;
  }

  if (cursor < value.length) nodes.push(value.slice(cursor));
  return nodes;
}

function highlightCode(value) {
  const nodes = [];
  let cursor = 0;
  let match;
  CODE_TOKEN_PATTERN.lastIndex = 0;

  while ((match = CODE_TOKEN_PATTERN.exec(value)) !== null) {
    if (match.index > cursor) nodes.push(value.slice(cursor, match.index));
    const token = match[0];
    const className = /^(\/\/|\/\*|#)/.test(token)
      ? "text-slate-400"
      : /^["'`]/.test(token)
        ? "text-amber-300"
        : /^\d/.test(token)
          ? "text-purple-300"
          : KEYWORD_PATTERN.test(token)
            ? "text-sky-300"
            : "";
    nodes.push(className ? <span key={match.index} className={className}>{token}</span> : token);
    cursor = CODE_TOKEN_PATTERN.lastIndex;
  }

  if (cursor < value.length) nodes.push(value.slice(cursor));
  return nodes;
}

export function LessonCodeBlock({ code, language = "" }) {
  return (
    <pre className="max-w-full overflow-x-auto whitespace-pre rounded-lg bg-slate-950 p-4 text-sm leading-6 text-green-200">
      <code className={language ? `language-${language}` : undefined}>{highlightCode(code || "")}</code>
    </pre>
  );
}

function isBlockStart(line) {
  return /^ {0,3}(?:`{3,}|#{1,6}\s|(?:[-*_]\s*){3,}$|>\s?|[-*+]\s+|\d+[.)]\s+)/.test(line);
}

export default function LessonMarkdown({ content = "" }) {
  const lines = String(content).replace(/\r\n?/g, "\n").split("\n");
  const blocks = [];
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) {
      index += 1;
      continue;
    }

    const fence = line.match(/^ {0,3}`{3,}\s*([\w+-]*)\s*$/);
    if (fence) {
      const codeLines = [];
      index += 1;
      while (index < lines.length && !/^ {0,3}`{3,}\s*$/.test(lines[index])) {
        codeLines.push(lines[index]);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push(<LessonCodeBlock key={`code-${index}`} code={codeLines.join("\n")} language={fence[1]} />);
      continue;
    }

    const heading = line.match(/^ {0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (heading) {
      const level = heading[1].length;
      const headingClass = "font-bold text-slate-950 dark:text-white";
      const children = renderInline(heading[2], `heading-${index}`);
      const headingProps = { key: `heading-${index}`, className: headingClass };
      const headingElement = level === 1 ? <h1 {...headingProps}>{children}</h1>
        : level === 2 ? <h2 {...headingProps}>{children}</h2>
          : level === 3 ? <h3 {...headingProps}>{children}</h3>
            : level === 4 ? <h4 {...headingProps}>{children}</h4>
              : level === 5 ? <h5 {...headingProps}>{children}</h5>
                : <h6 {...headingProps}>{children}</h6>;
      blocks.push(headingElement);
      index += 1;
      continue;
    }

    if (/^ {0,3}(?:[-*_]\s*){3,}$/.test(line)) {
      blocks.push(<hr key={`rule-${index}`} className="border-slate-300 dark:border-slate-700" />);
      index += 1;
      continue;
    }

    const listItem = line.match(/^ {0,3}([-*+]|\d+[.)])\s+(.+)$/);
    if (listItem) {
      const ordered = /^\d/.test(listItem[1]);
      const items = [];
      while (index < lines.length) {
        const item = lines[index].match(/^ {0,3}([-*+]|\d+[.)])\s+(.+)$/);
        if (!item || /^\d/.test(item[1]) !== ordered) break;
        items.push(<li key={`list-${index}`}>{renderInline(item[2], `list-${index}`)}</li>);
        index += 1;
      }
      blocks.push(ordered
        ? <ol key={`ordered-${index}`} className="list-decimal space-y-1 pl-6">{items}</ol>
        : <ul key={`unordered-${index}`} className="list-disc space-y-1 pl-6">{items}</ul>);
      continue;
    }

    if (/^ {0,3}>\s?/.test(line)) {
      const quoteLines = [];
      while (index < lines.length && /^ {0,3}>\s?/.test(lines[index])) {
        quoteLines.push(lines[index].replace(/^ {0,3}>\s?/, ""));
        index += 1;
      }
      blocks.push(<blockquote key={`quote-${index}`} className="border-l-4 border-green-500 pl-4 text-slate-600 dark:text-slate-300">{renderInline(quoteLines.join(" "), `quote-${index}`)}</blockquote>);
      continue;
    }

    const paragraph = [line];
    index += 1;
    while (index < lines.length && lines[index].trim() && !isBlockStart(lines[index])) {
      paragraph.push(lines[index]);
      index += 1;
    }
    blocks.push(<p key={`paragraph-${index}`} className="whitespace-pre-wrap">{renderInline(paragraph.join("\n"), `paragraph-${index}`)}</p>);
  }

  return <div className="space-y-3 leading-7 text-slate-700 dark:text-slate-300">{blocks}</div>;
}

export function LessonMarkdownEditor({ label, value, onChange, rows = 8, placeholder = "" }) {
  const [previewing, setPreviewing] = useState(false);
  const textareaRef = useRef(null);

  const insertMarkdown = (prefix, suffix = "", fallback = "text") => {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const selected = value.slice(start, end) || fallback;
    const nextValue = `${value.slice(0, start)}${prefix}${selected}${suffix}${value.slice(end)}`;
    onChange(nextValue);
    requestAnimationFrame(() => {
      textarea.focus();
      const selectionStart = start + prefix.length;
      textarea.setSelectionRange(selectionStart, selectionStart + selected.length);
    });
  };

  return (
    <div className="sm:col-span-2">
      <span className="text-sm font-semibold">{label}</span>
      <div className="mt-1 overflow-hidden rounded-xl border border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-950">
        <div role="toolbar" aria-label={`${label} formatting`} className="flex flex-wrap gap-1 border-b border-slate-200 p-2 dark:border-slate-800">
          <button type="button" disabled={previewing} onClick={() => insertMarkdown("**", "**", "bold text")} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Bold</button>
          <button type="button" disabled={previewing} onClick={() => insertMarkdown("## ", "", "Heading")} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Heading</button>
          <button type="button" disabled={previewing} onClick={() => insertMarkdown("- ", "", "List item")} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">List</button>
          <button type="button" disabled={previewing} onClick={() => insertMarkdown("[", "](https://example.com)", "link text")} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Link</button>
          <button type="button" disabled={previewing} onClick={() => insertMarkdown("![", "](https://example.com/image.png)", "image description")} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Image</button>
          <button type="button" disabled={previewing} onClick={() => insertMarkdown("```javascript\n", "\n```", "code")} className="rounded border px-2 py-1 text-xs font-bold disabled:opacity-50">Code block</button>
          <span className="ml-auto flex gap-1">
            <button type="button" aria-pressed={!previewing} onClick={() => setPreviewing(false)} className="rounded border px-2 py-1 text-xs">Edit</button>
            <button type="button" aria-pressed={previewing} onClick={() => setPreviewing(true)} className="rounded border px-2 py-1 text-xs">Preview</button>
          </span>
        </div>
        {previewing ? (
          <div className="min-h-32 p-3" aria-label={`${label} preview`}>
            {value ? <LessonMarkdown content={value} /> : <p className="text-sm text-slate-500">Nothing to preview yet.</p>}
          </div>
        ) : (
          <textarea
            ref={textareaRef}
            rows={rows}
            value={value}
            placeholder={placeholder}
            onChange={(event) => onChange(event.target.value)}
            className="w-full resize-y bg-transparent px-3 py-2.5 text-sm font-normal text-slate-900 outline-none dark:text-slate-100"
          />
        )}
      </div>
      <p className="mt-1 text-xs font-normal text-slate-500">Markdown is rendered safely; raw HTML is displayed as text.</p>
    </div>
  );
}

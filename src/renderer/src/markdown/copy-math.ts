// 复制含公式的选区：KaTeX 每个公式有两份文字（给读屏的 MathML 和画出来的 HTML），按原样取纯文本会两份都带上、还逐个字母分行。
// 这里把选区里的公式换成 `$TeX$`（块级 `$$TeX$$`，TeX 取自 MathML 的 annotation）再取文字；端点落在公式中间时扩到整个公式。
// Ctrl+C / 右键复制走 document 的 copy 监听（KaTeX 加载后挂上，Markdown.tsx），选中即复制（use-copy-on-select.ts）直接调 selectionText。

function closestKatex(node: Node): Element | null {
  const element = node instanceof Element ? node : node.parentElement;
  return element?.closest(".katex") ?? null;
}

/** 公式里从这个点到公式结尾（side="after"）或从公式开头到这个点（"before"）有没有字。 */
function touched(node: Node, offset: number, math: Element, side: "before" | "after"): boolean {
  const part = document.createRange();
  if (side === "after") {
    part.setStart(node, offset);
    part.setEndAfter(math);
  } else {
    part.setStartBefore(math);
    part.setEnd(node, offset);
  }
  return part.toString() !== "";
}

/** 选区里有公式时克隆出来的内容（已扩到整个公式），没有公式是 null。 */
function mathFragment(selection: Selection): DocumentFragment | null {
  if (selection.isCollapsed || selection.rangeCount === 0) return null;
  // 克隆一份再扩：不动用户看到的选区。
  const range = selection.getRangeAt(0).cloneRange();
  // 端点在公式里且确实选到了公式的字才扩：三击选段时终点常落在下一块公式的开头（一个字都没选到），那就退到公式外。
  const start = closestKatex(range.startContainer);
  if (start) {
    if (touched(range.startContainer, range.startOffset, start, "after")) range.setStartBefore(start);
    else range.setStartAfter(start);
  }
  const end = closestKatex(range.endContainer);
  if (end) {
    if (touched(range.endContainer, range.endOffset, end, "before")) range.setEndAfter(end);
    else range.setEndBefore(end);
  }
  const fragment = range.cloneContents();
  return fragment.querySelector(".katex") ? fragment : null;
}

/** 公式换成带分隔符的 TeX 后，按排版取文字（innerText 要元素在文档里才认块级换行）。 */
function plainText(fragment: DocumentFragment): string {
  for (const math of fragment.querySelectorAll(".katex")) {
    const tex = math.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    if (tex == null) continue;
    math.replaceWith(math.closest(".katex-display") ? `$$${tex}$$` : `$${tex}$`);
  }
  const host = document.createElement("div");
  host.className = "md-copy-host";
  host.append(fragment);
  document.body.append(host);
  const text = host.innerText;
  host.remove();
  return text;
}

/** 选区的纯文本，公式是 TeX 原文。 */
export function selectionText(selection: Selection): string {
  const fragment = mathFragment(selection);
  return fragment ? plainText(fragment) : selection.toString();
}

/** document 的 copy 监听：选区有公式时改写纯文本，HTML 照常（富文本编辑器认 MathML）；没有公式不插手。 */
export function onCopyMath(event: ClipboardEvent): void {
  const selection = window.getSelection();
  if (!selection || !event.clipboardData) return;
  const fragment = mathFragment(selection);
  if (!fragment) return;
  const html = document.createElement("div");
  html.append(fragment.cloneNode(true));
  event.clipboardData.setData("text/html", html.innerHTML);
  event.clipboardData.setData("text/plain", plainText(fragment));
  event.preventDefault();
}

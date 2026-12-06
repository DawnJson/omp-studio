// 对话内查找的匹配（纯函数）：在一段文字里找不分大小写的子串，返回每处的 [起, 止) 偏移（原文的下标），按出现顺序、互不重叠。

/** 逐字转小写，但长度不变（偏移要对回原文）：整串转完长度没变就直接用，否则逐个字符转，转出来不是一个字符的保留原样（如 "İ"）。 */
function foldCase(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let out = "";
  for (const char of text) {
    const folded = char.toLowerCase();
    out += folded.length === char.length ? folded : char;
  }
  return out;
}

export function findOffsets(text: string, query: string): [number, number][] {
  if (query === "") return [];
  const haystack = foldCase(text);
  const needle = foldCase(query);
  const hits: [number, number][] = [];
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, at + needle.length)) {
    hits.push([at, at + needle.length]);
  }
  return hits;
}

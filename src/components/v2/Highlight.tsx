import React from 'react';

/** 검색어와 같은 부분을 강조. HTML 문자열을 만들지 않고 글자 조각을 React 노드로만 나눔 */
export const Highlight: React.FC<{ text: string; query: string }> = ({ text, query }) => {
  const parts = splitMatches(text, query);
  return (
    <>
      {parts.map((p, i) =>
        p.hit ? (
          <mark key={i} className="bg-transparent text-accent-ink shadow-[inset_0_-6px_0_var(--accent-soft)]">
            {p.text}
          </mark>
        ) : (
          <React.Fragment key={i}>{p.text}</React.Fragment>
        )
      )}
    </>
  );
};

/** 대소문자를 가리지 않고 query가 나오는 곳마다 나눔 (정규식을 만들지 않아 특수문자도 그대로 비교) */
export function splitMatches(text: string, query: string): Array<{ text: string; hit: boolean }> {
  const q = (query || '').trim().toLowerCase();
  const src = text || '';
  const low = src.toLowerCase();
  // 소문자로 바꾸며 길이가 달라지는 글자가 있으면 위치가 어긋나므로 강조하지 않음
  if (!q || low.length !== src.length) return [{ text: src, hit: false }];
  const out: Array<{ text: string; hit: boolean }> = [];
  let at = 0;
  for (let i = low.indexOf(q); i >= 0; i = low.indexOf(q, at)) {
    if (i > at) out.push({ text: src.slice(at, i), hit: false });
    out.push({ text: src.slice(i, i + q.length), hit: true });
    at = i + q.length;
  }
  if (at < src.length || out.length === 0) out.push({ text: src.slice(at), hit: false });
  return out;
}

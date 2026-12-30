// What a tool answers with: the operation's result as compact JSON, with its lists cut when
// it is longer than an agent can take in one answer. A client refuses such an answer whole
// (Claude Code past 25,000 tokens), so part of it with its counts is worth more.

/** The longest answer, in characters: under 25,000 tokens, with Korean at about one a letter. */
const ANSWER_LIMIT = 40_000;
/** The longest plan: it is to be shown to the person, who reads its counts and a sample. */
const PLAN_LIMIT = 12_000;

/** The most items a list keeps, tried from the longest. */
const LENGTHS = [200, 100, 50, 30, 20, 10, 5, 3, 1];

/** The lists nobody may miss a part of: broken rules, files to upload, the tables changed. */
const WHOLE = new Set(["warnings", "uploads", "tables"]);

/** How many of a list's items came back, by where the list is: "sessions[].talks". */
type Counts = Record<string, { shown: number; total: number }>;

/** The value with no list longer than `length`; `counts` says what became of each. */
function shorten(value: unknown, length: number, counts: Counts, path = ""): unknown {
  if (Array.isArray(value)) {
    const kept = value.slice(0, length);
    const count = (counts[path || "result"] ??= { shown: 0, total: 0 });
    count.shown += kept.length;
    count.total += value.length;
    return kept.map((item) => shorten(item, length, counts, `${path}[]`));
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [
      key,
      WHOLE.has(key) ? item : shorten(item, length, counts, path ? `${path}.${key}` : key),
    ]),
  );
}

export type Asked = {
  /** The operation writes, though a dry run of it keeps nothing. */
  writes: boolean;
  dryRun: boolean;
  /** The arguments the operation takes, by which a read is narrowed. */
  takes: readonly string[];
};

function note({ writes, dryRun, takes }: Asked): string {
  const lists =
    "결과가 길어 목록의 일부만 반환했습니다. lists는 목록별로 반환한 항목 수(shown)와 전체 항목 수(total)입니다.";
  if (dryRun) {
    return `${lists} 저장하면 반환하지 않은 항목도 모두 변경됩니다. 사용자에게 전체 건수를 함께 제시합니다.`;
  }
  if (writes) return `${lists} 반환하지 않은 항목도 모두 저장되었습니다.`;
  return takes.length
    ? `${lists} 나머지는 인자로 범위를 좁혀 다시 조회합니다: ${takes.join(", ")}.`
    : lists;
}

/**
 * The text of an answer. Past the limit every list is cut to the same length, the longest
 * that fits, and `truncated` says so first. Text is never cut: an agent might send it back
 * as the whole. An answer that no cut brings under the limit comes back whole.
 */
export function answerText(
  result: unknown,
  asked: Asked,
  limit = asked.dryRun ? PLAN_LIMIT : ANSWER_LIMIT,
): string {
  const whole = JSON.stringify(result) ?? "null";
  if (whole.length <= limit) return whole;
  for (const length of LENGTHS) {
    const counts: Counts = {};
    const short = shorten(result, length, counts);
    const cut = Object.entries(counts).filter(([, { shown, total }]) => shown < total);
    if (!cut.length) continue;
    const text = JSON.stringify({
      truncated: { note: note(asked), lists: Object.fromEntries(cut) },
      ...(Array.isArray(short) ? { result: short } : (short as object)),
    });
    if (text.length <= limit) return text;
  }
  return whole;
}

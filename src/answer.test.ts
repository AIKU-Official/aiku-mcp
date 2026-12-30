import { describe, expect, it } from "vitest";
import { answerText, type Asked } from "./answer";

const READ: Asked = { writes: false, dryRun: false, takes: ["season", "limit"] };
const PLAN: Asked = { writes: true, dryRun: true, takes: ["members"] };
const SAVED: Asked = { writes: true, dryRun: false, takes: ["members"] };

const rows = (count: number) =>
  Array.from({ length: count }, (_, i) => ({ id: i, name: "홍길동", note: "가".repeat(20) }));

type Cut = {
  truncated: { note: string; lists: Record<string, { shown: number; total: number }> };
  [key: string]: unknown;
};

describe("answerText", () => {
  it("is the result as compact JSON", () => {
    expect(answerText({ found: 1, rows: [1, 2] }, READ)).toBe('{"found":1,"rows":[1,2]}');
    expect(answerText(null, READ)).toBe("null");
    expect(answerText(undefined, READ)).toBe("null");
  });

  it("cuts the lists of a long answer, says how many there are and how to narrow it", () => {
    const text = answerText({ count: 300, rows: rows(300) }, READ, 5_000);
    expect(text.length).toBeLessThanOrEqual(5_000);
    const answer = JSON.parse(text) as Cut;
    expect(Object.keys(answer)[0]).toBe("truncated");
    expect(answer.count).toBe(300);
    expect(answer.rows).toEqual(rows(300).slice(0, 50));
    expect(answer.truncated.lists).toEqual({ rows: { shown: 50, total: 300 } });
    expect(answer.truncated.note).toContain("다시 조회합니다: season, limit.");
  });

  it("counts a list inside the items of another over all of them", () => {
    const sessions = [40, 60, 2].map((count) => ({ talks: rows(count) }));
    const answer = JSON.parse(answerText({ sessions }, READ, 5_000)) as Cut;
    expect(answer.truncated.lists).toEqual({ "sessions[].talks": { shown: 62, total: 102 } });
  });

  it("puts an answer that is itself a list under result", () => {
    const answer = JSON.parse(answerText(rows(300), READ, 5_000)) as Cut;
    expect(answer.result).toHaveLength(50);
    expect(answer.truncated.lists).toEqual({ result: { shown: 50, total: 300 } });
  });

  it("keeps a plan's counts and warnings whole, and says the rest changes too", () => {
    const warnings = Array.from({ length: 60 }, (_, i) => `경고 ${i}`);
    const plan = { dry_run: true, count: 300, rows_changed: 300, changes: rows(300), warnings };
    const answer = JSON.parse(answerText(plan, PLAN)) as Cut;
    expect(answer).toMatchObject({ dry_run: true, count: 300, rows_changed: 300, warnings });
    expect((answer.changes as unknown[]).length).toBeLessThan(300);
    expect(answer.truncated.note).toContain("반환하지 않은 항목도 모두 변경됩니다");
    // The same answer once saved is given at more length.
    expect(answerText(plan, SAVED)).toBe(JSON.stringify(plan));
    expect(answerText(plan, SAVED, 5_000)).toContain("모두 저장되었습니다");
  });

  it("never cuts text", () => {
    const project = { markdown: "가".repeat(6_000), tags: ["LLM", "CV"] };
    expect(answerText(project, READ, 5_000)).toBe(JSON.stringify(project));
  });
});

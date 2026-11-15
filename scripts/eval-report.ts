import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

export const EVAL_REPORT_PATH = fileURLToPath(
  new URL("../docs/eval/2026-11-15-memory-persona-eval.md", import.meta.url),
);

const REPORT_TITLE = "# 记忆与人格评测报告（M2-C 验收）";
const SECTION_IDS = ["deterministic", "real-signals"] as const;

export type EvalReportSection = (typeof SECTION_IDS)[number];

export interface EvalAssertion {
  item: string;
  expectation: string;
  actual: string;
  passed: boolean;
}

export function escapeTableCell(value: string): string {
  return value.replaceAll("|", "\\|").replaceAll("\n", " ");
}

export function renderAssertionTable(rows: EvalAssertion[]): string {
  return [
    "| 项 | 期望 | 实际 | 结果 |",
    "| --- | --- | --- | --- |",
    ...rows.map(
      (row) =>
        `| ${escapeTableCell(row.item)} | ${escapeTableCell(row.expectation)} | ${escapeTableCell(row.actual)} | ${row.passed ? "通过" : "失败"} |`,
    ),
  ].join("\n");
}

function readSection(text: string, section: EvalReportSection): string | null {
  const startMarker = `<!-- ${section}:start -->`;
  const endMarker = `<!-- ${section}:end -->`;
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start < 0 || end <= start) return null;
  return text.slice(start + startMarker.length, end).trim();
}

export async function writeEvalReportSection(
  section: EvalReportSection,
  markdown: string,
): Promise<string> {
  let existing = "";
  try {
    existing = await readFile(EVAL_REPORT_PATH, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const sections = new Map<EvalReportSection, string>();
  for (const sectionId of SECTION_IDS) {
    const content = readSection(existing, sectionId);
    if (content !== null) sections.set(sectionId, content);
  }
  sections.set(section, markdown.trim());
  const blocks = SECTION_IDS.filter((sectionId) => sections.has(sectionId)).map(
    (sectionId) =>
      `<!-- ${sectionId}:start -->\n${sections.get(sectionId) ?? ""}\n<!-- ${sectionId}:end -->`,
  );
  await writeFile(EVAL_REPORT_PATH, `${REPORT_TITLE}\n\n${blocks.join("\n\n")}\n`, "utf8");
  return EVAL_REPORT_PATH;
}

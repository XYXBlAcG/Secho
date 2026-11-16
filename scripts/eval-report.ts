import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { format, resolveConfig } from "prettier";

const EVAL_DIRECTORY = new URL("../docs/eval/", import.meta.url);

export interface EvalReportDefinition {
  path: string;
  title: string;
  sections: readonly string[];
}

export const MEMORY_PERSONA_EVAL_REPORT: EvalReportDefinition = {
  path: fileURLToPath(new URL("2026-11-15-memory-persona-eval.md", EVAL_DIRECTORY)),
  title: "# 记忆与人格评测报告（M2-C 验收）",
  sections: ["deterministic", "real-signals"],
};

export const CHAT_NATIVE_EVAL_REPORT: EvalReportDefinition = {
  path: fileURLToPath(new URL("2026-11-16-chat-native-eval.md", EVAL_DIRECTORY)),
  title: "# 聊天原生化真人感评测报告（N5 验收）",
  sections: ["overview", "web", "telegram", "limits"],
};

export const PROACTIVE_EVAL_REPORT: EvalReportDefinition = {
  path: fileURLToPath(new URL("2026-11-16-proactive-e2e.md", EVAL_DIRECTORY)),
  title: "# 主动对话 worker 真实 E2E 报告（M3 验收）",
  sections: ["setup", "cases", "samples", "limits"],
};

export const PROACTIVE_POLICY_EVAL_REPORT: EvalReportDefinition = {
  path: fileURLToPath(new URL("2026-11-16-proactive-policy-simulation.md", EVAL_DIRECTORY)),
  title: "# 主动消息策略 7 天仿真验收报告（M3 收尾）",
  sections: ["method", "timeline", "feedback", "assertions", "limits"],
};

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

function readSection(text: string, section: string): string | null {
  const startMarker = `<!-- ${section}:start -->`;
  const endMarker = `<!-- ${section}:end -->`;
  const start = text.indexOf(startMarker);
  const end = text.indexOf(endMarker);
  if (start < 0 || end <= start) return null;
  return text.slice(start + startMarker.length, end).trim();
}

export async function writeEvalReportSection(
  report: EvalReportDefinition,
  section: string,
  markdown: string,
): Promise<string> {
  if (!report.sections.includes(section))
    throw new Error(`未知的评测报告小节：${section}（${report.path}）`);
  let existing = "";
  try {
    existing = await readFile(report.path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const sections = new Map<string, string>();
  for (const sectionId of report.sections) {
    const content = readSection(existing, sectionId);
    if (content !== null) sections.set(sectionId, content);
  }
  sections.set(section, markdown.trim());
  const blocks = report.sections
    .filter((sectionId) => sections.has(sectionId))
    .map(
      (sectionId) =>
        `<!-- ${sectionId}:start -->\n${sections.get(sectionId) ?? ""}\n<!-- ${sectionId}:end -->`,
    );
  const raw = `${report.title}\n\n${blocks.join("\n\n")}\n`;
  const prettierOptions = await resolveConfig(report.path);
  const formatted = await format(raw, { ...(prettierOptions ?? {}), filepath: report.path });
  await writeFile(report.path, formatted, "utf8");
  return report.path;
}

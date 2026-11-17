import type { CharacterPreset } from "@secho/core";
import type { Session } from "./eval-chat-naturalness.ts";

export const DIALOGUE_STAGE_LABELS: Record<string, string> = {
  baseline: "原版 · 首次测试",
  candidate: "首轮改写",
  tuned: "事实边界调整",
  faithful: "原味校准",
  service: "服务链路",
  "turns-before": "本轮调整前",
  "turns-after": "连续回合与潜台词",
  "turns-refined": "等待规则复核",
  "turns-resume": "安静后恢复聊天",
};

function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

export function renderDialogueComparison(
  sessions: readonly Session[],
  snapshots: Record<string, { presets: readonly CharacterPreset[] }>,
): string {
  const names: Record<string, string> = {
    banami_ana: "八奈见杏菜",
    senjougahara_hitagi: "战场原黑仪",
  };
  const scenes: Record<string, string> = {
    ordinary: "普通闲聊",
    compliment: "被夸与表达好感",
    study: "考试与抱怨",
    repair: "冒犯与修复",
    "other-person": "其他同学与安排",
    quiet: "疲惫与安静",
    "held-out": "独立服务场景",
    "turn-batches": "连续输入、玩笑与安静",
  };
  const stages = [...new Set(sessions.map((session) => session.stage))];
  const groups = [
    ...new Set(
      sessions.map((session) => `${session.character}/${session.scenario}/${session.channel}`),
    ),
  ];
  const sections = groups
    .map((group) => {
      const matching = sessions.filter(
        (session) => `${session.character}/${session.scenario}/${session.channel}` === group,
      );
      const count = Math.max(...matching.map((session) => session.turns.length));
      const rows = Array.from({ length: count }, (_, index) => {
        const user = matching.find((session) => session.turns[index])?.turns[index]?.user ?? "";
        return `<tr><th>${index + 1}<pre>${escapeHtml(user)}</pre></th>${stages
          .map((stage) => {
            const turn = matching.find((session) => session.stage === stage)?.turns[index];
            return `<td>${
              turn
                ? `${turn.seedOnly ? `<small>沿用 ${escapeHtml(turn.originStage ?? "")} 已有输出作上下文，本格未调用模型</small>` : ""}<pre>${escapeHtml(turn.raw)}</pre>${turn.publicText !== undefined ? `<details><summary>实际公开回复${turn.silent ? "（等待，无新气泡）" : ""}</summary><pre>${escapeHtml(turn.publicText || "（无）")}</pre><pre>${escapeHtml(JSON.stringify({ before: turn.stateBefore, after: turn.stateAfter }, null, 2))}</pre></details>` : ""}${
                    turn.delivery
                      ? `<details><summary>服务端分段计划</summary>${turn.delivery
                          .map(
                            (part) => `<pre>${part.typingAfterMs}ms typing → ${part.sendAfterMs}ms
${escapeHtml(part.text)}</pre>`,
                          )
                          .join("")}</details>`
                      : ""
                  }`
                : '<span class="missing">未运行</span>'
            }</td>`;
          })
          .join("")}</tr>`;
      }).join("");
      const [character, scene, channel] = group.split("/");
      return `<section><h2>${escapeHtml(names[character!] ?? character!)} · ${escapeHtml(scenes[scene!] ?? scene!)} · ${channel === "web" ? "Web" : "Telegram"}</h2><div class="scroll"><table><thead><tr><th>用户消息</th>${stages.map((stage) => `<th>${escapeHtml(DIALOGUE_STAGE_LABELS[stage] ?? stage)}<small>${escapeHtml(stage)}</small></th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div></section>`;
    })
    .join("");
  const configurations = stages
    .filter((stage) => snapshots[stage])
    .map(
      (stage) =>
        `<details><summary>${escapeHtml(DIALOGUE_STAGE_LABELS[stage] ?? stage)} · 配置快照</summary>${snapshots[stage]!.presets.map((preset) => `<h3>${escapeHtml(preset.name)}</h3><pre>${escapeHtml(JSON.stringify({ address: preset.defaultAddress, weights: preset.attributeWeights, speech: preset.profile?.speech, style: preset.profile?.speechStyle }, null, 2))}</pre>`).join("")}</details>`,
    )
    .join("");
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>角色对话横向对照</title><style>body{font-family:system-ui,sans-serif;margin:28px;color:#222;background:#faf9f6}h1{font-size:26px}h2{font-size:19px;margin-top:40px}.scroll{overflow:auto}table{border-collapse:collapse;width:100%;table-layout:fixed;min-width:${Math.max(1000, 250 * (stages.length + 1))}px}th,td{vertical-align:top;text-align:left;padding:16px;background:white;border-bottom:1px solid #e5e3dd}thead th{background:#eeeae1;position:sticky;top:0}th:first-child{width:190px}small{display:block;font-weight:400;color:#777;margin-top:5px}pre{font:inherit;white-space:pre-wrap;overflow-wrap:anywhere;margin:6px 0;line-height:1.7}.missing{color:#aaa}a{color:#3a5a79}p{line-height:1.7}</style><h1>角色对话横向对照</h1><p>各列保留模型原始输出与原顺序，未净化、未挑选。每个场景从空历史开始，各列内后续回复沿用本列自己的历史。空缺表示该版本没有运行该场景。</p><p><a href="results.json">配置快照、原始数据与计量</a></p>${configurations}${sections}</html>`;
}

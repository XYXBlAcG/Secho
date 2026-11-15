import type { AttributeDefinition, AttributeWeight, AttributeWeights } from "@secho/contracts";
import { useState } from "react";
import { groupAttributeDefinitions, readWeight } from "../lib/persona.ts";

interface AttributeWeightRowProps {
  definition: AttributeDefinition;
  setting: AttributeWeight;
  refined?: boolean;
  onChangeWeight: (attributeId: string, weight: number) => void;
  onToggleLock: (attributeId: string) => void;
}

function AttributeWeightRow({
  definition,
  setting,
  refined = false,
  onChangeWeight,
  onToggleLock,
}: AttributeWeightRowProps) {
  return (
    <div className={`py-3 ${refined ? "pl-3" : ""}`}>
      <div className="flex items-baseline gap-3">
        <div className="min-w-0 flex-1">
          <p className={`text-sm ${setting.weight > 0 ? "text-ink" : "text-muted"}`}>
            {definition.names.zh}
            {refined && (
              <span className="ml-2 rounded-full bg-accent/10 px-1.5 py-0.5 text-[10px] font-normal text-accent">
                细化
              </span>
            )}
          </p>
          <p className="mt-0.5 truncate text-xs text-muted/80">{definition.description}</p>
        </div>
        <span className="w-8 shrink-0 text-right text-xs tabular-nums text-muted">
          {setting.weight}
        </span>
        <button
          type="button"
          onClick={() => onToggleLock(definition.id)}
          aria-pressed={setting.locked}
          aria-label={setting.locked ? `解锁${definition.names.zh}` : `锁定${definition.names.zh}`}
          className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] transition-colors ${
            setting.locked
              ? "bg-accent/15 text-accent"
              : "text-muted/60 hover:bg-panel hover:text-muted"
          }`}
        >
          锁
        </button>
      </div>
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        value={setting.weight}
        onChange={(event) => onChangeWeight(definition.id, Number(event.target.value))}
        aria-label={`${definition.names.zh}权重`}
        className="mt-2 h-1 w-full cursor-pointer accent-accent"
      />
    </div>
  );
}

interface StudioAttributeListProps {
  definitions: AttributeDefinition[];
  weights: AttributeWeights;
  onChangeWeight: (attributeId: string, weight: number) => void;
  onToggleLock: (attributeId: string) => void;
}

export function StudioAttributeList({
  definitions,
  weights,
  onChangeWeight,
  onToggleLock,
}: StudioAttributeListProps) {
  const [expandedParents, setExpandedParents] = useState<ReadonlySet<string>>(new Set());
  const groups = groupAttributeDefinitions(definitions);

  const toggleParent = (attributeId: string) => {
    setExpandedParents((current) => {
      const next = new Set(current);
      if (next.has(attributeId)) next.delete(attributeId);
      else next.add(attributeId);
      return next;
    });
  };

  return (
    <ul className="min-w-0 flex-1">
      {groups.map((group) => {
        const expanded = expandedParents.has(group.parent.id);
        const activeChildren = group.children.filter(
          (child) => readWeight(weights, child.id).weight > 0,
        ).length;
        return (
          <li key={group.parent.id}>
            <AttributeWeightRow
              definition={group.parent}
              setting={readWeight(weights, group.parent.id)}
              onChangeWeight={onChangeWeight}
              onToggleLock={onToggleLock}
            />
            {group.children.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => toggleParent(group.parent.id)}
                  aria-expanded={expanded}
                  className="mb-1 ml-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] text-muted/70 transition-colors hover:bg-panel hover:text-muted"
                >
                  <span>
                    细化 {group.children.length}
                    {activeChildren > 0 && (
                      <span className="text-accent"> · {activeChildren} 启用</span>
                    )}
                  </span>
                  <span aria-hidden="true">{expanded ? "▾" : "▸"}</span>
                </button>
                {expanded && (
                  <ul className="ml-2 border-l border-ink/5 pl-1">
                    {group.children.map((child) => (
                      <li key={child.id}>
                        <AttributeWeightRow
                          definition={child}
                          setting={readWeight(weights, child.id)}
                          refined
                          onChangeWeight={onChangeWeight}
                          onToggleLock={onToggleLock}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

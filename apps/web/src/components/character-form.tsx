import { useState, type FormEvent } from "react";
import { useCreateCharacter } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

interface CharacterFormProps {
  onDone: () => void;
}

const fieldClassName =
  "w-full rounded-xl bg-canvas/70 px-4 py-3 text-[15px] text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

export function CharacterForm({ onDone }: CharacterFormProps) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [personality, setPersonality] = useState("");
  const [scenario, setScenario] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const createCharacter = useCreateCharacter();

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (name.trim().length === 0 || description.trim().length === 0) {
      setValidation("名字和描述需要填写");
      return;
    }
    setValidation(null);
    createCharacter.mutate(
      {
        name: name.trim(),
        core: {
          description: description.trim(),
          personality: personality.trim(),
          scenario: scenario.trim(),
          firstMessage: "",
          exampleDialogue: "",
        },
      },
      { onSuccess: onDone },
    );
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 rounded-2xl bg-panel p-3">
      <input
        aria-label="名字"
        value={name}
        onChange={(event) => setName(event.target.value)}
        placeholder="名字"
        autoFocus
        className={fieldClassName}
      />
      <input
        aria-label="一句话描述"
        value={description}
        onChange={(event) => setDescription(event.target.value)}
        placeholder="一句话描述"
        className={fieldClassName}
      />
      <input
        aria-label="性格"
        value={personality}
        onChange={(event) => setPersonality(event.target.value)}
        placeholder="性格（可选）"
        className={fieldClassName}
      />
      <input
        aria-label="场景"
        value={scenario}
        onChange={(event) => setScenario(event.target.value)}
        placeholder="场景（可选）"
        className={fieldClassName}
      />
      {validation !== null && <p className="px-1 text-sm text-danger">{validation}</p>}
      {createCharacter.error !== null && <ErrorBar message={createCharacter.error.message} />}
      <div className="flex gap-2 pt-1">
        <button
          type="submit"
          disabled={createCharacter.isPending}
          className="rounded-xl bg-accent px-4 py-2.5 text-sm font-medium text-canvas transition-opacity hover:opacity-90 disabled:opacity-40"
        >
          创建
        </button>
        <button
          type="button"
          onClick={onDone}
          className="rounded-xl px-4 py-2.5 text-sm text-muted transition-colors hover:bg-canvas/50 hover:text-ink"
        >
          取消
        </button>
      </div>
    </form>
  );
}

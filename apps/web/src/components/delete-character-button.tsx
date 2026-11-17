import { useNavigate } from "react-router";
import { useDeleteCharacter } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";

export function DeleteCharacterButton({
  characterId,
  name,
}: {
  characterId: string;
  name: string;
}) {
  const deletion = useDeleteCharacter();
  const navigate = useNavigate();
  return (
    <>
      <button
        type="button"
        disabled={deletion.isPending}
        className="text-xs text-muted hover:text-red-500 disabled:opacity-40"
        onClick={() => {
          if (!window.confirm(`删除「${name}」及其全部会话和记忆？`)) return;
          deletion.mutate(characterId, {
            onSuccess: () => {
              void navigate("/", { replace: true });
            },
          });
        }}
      >
        {deletion.isPending ? "删除中" : "删除人物"}
      </button>
      {deletion.error && (
        <ErrorBar message={deletion.error.message} onClose={() => deletion.reset()} />
      )}
    </>
  );
}

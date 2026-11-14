import { useEffect, useState, type ChangeEvent, type KeyboardEvent } from "react";
import { CHARACTER_ADDRESS_MAX_LENGTH, parseCharacterAddressInput } from "../lib/address.ts";
import { useCharacterAddress, useSaveCharacterAddress } from "../lib/queries.ts";
import { ErrorBar } from "./error-bar.tsx";
import { LoadingDots } from "./loading-dots.tsx";

const SAVED_NOTICE_DURATION_MS = 1800;

export function CharacterAddressField({ characterId }: { characterId: string }) {
  const address = useCharacterAddress(characterId);
  const save = useSaveCharacterAddress(characterId);
  const [value, setValue] = useState("");
  const [validation, setValidation] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<number | null>(null);

  useEffect(() => {
    if (address.data === undefined) return;
    setValue(address.data.address ?? "");
  }, [address.data]);

  useEffect(() => {
    if (savedAt === null) return;
    const timer = setTimeout(() => setSavedAt(null), SAVED_NOTICE_DURATION_MS);
    return () => clearTimeout(timer);
  }, [savedAt]);

  if (address.isPending) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted">
        <span>TA 怎么称呼你</span>
        <LoadingDots />
      </div>
    );
  }

  if (address.data === undefined) {
    return (
      <ErrorBar
        message={address.error?.message ?? "称呼加载失败"}
        action="重试"
        onAction={() => void address.refetch()}
      />
    );
  }

  const savedAddress = address.data.address;

  const commit = () => {
    const parsed = parseCharacterAddressInput(value);
    if (parsed.error !== null) {
      setValidation(parsed.error);
      return;
    }
    setValidation(null);
    if (parsed.address === savedAddress) {
      setValue(savedAddress ?? "");
      return;
    }
    save.mutate({ address: parsed.address }, { onSuccess: () => setSavedAt(Date.now()) });
  };

  const change = (event: ChangeEvent<HTMLInputElement>) => {
    setValue(event.target.value);
    setValidation(null);
    if (save.error !== null) save.reset();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
    event.preventDefault();
    commit();
  };

  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <label htmlFor="character-address" className="shrink-0 text-xs text-muted">
        TA 怎么称呼你
      </label>
      <input
        id="character-address"
        value={value}
        onChange={change}
        onBlur={commit}
        onKeyDown={handleKeyDown}
        maxLength={CHARACTER_ADDRESS_MAX_LENGTH}
        placeholder="阿澄"
        disabled={save.isPending}
        className="w-28 min-w-0 rounded-lg bg-panel/70 px-2.5 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30 disabled:opacity-50"
      />
      {save.isPending && <LoadingDots className="text-muted" />}
      {savedAt !== null && <span className="text-[11px] text-accent/80">已保存</span>}
      {validation !== null && (
        <span role="alert" className="text-[11px] text-danger">
          {validation}
        </span>
      )}
      {save.error !== null && (
        <span role="alert" className="text-[11px] text-danger">
          {save.error.message}
        </span>
      )}
    </div>
  );
}

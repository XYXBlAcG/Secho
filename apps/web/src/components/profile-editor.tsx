import { speechProfileSchema, type SpeechProfile } from "@secho/contracts";
import {
  PROFILE_FIELD_LABELS,
  PROFILE_LIMITS,
  PROFILE_TOTAL_MAX_CHARS,
  appendListEntry,
  removeListEntry,
  replaceListEntry,
  type ProfileDialogueForm,
  type ProfileErrors,
  type ProfileForm,
} from "../lib/profile.ts";

interface ProfileEditorProps {
  form: ProfileForm;
  errors: ProfileErrors;
  totalChars: number;
  onChange: (form: ProfileForm) => void;
}

const INPUT_CLASS =
  "min-w-0 flex-1 rounded-lg bg-panel/70 px-2.5 py-1.5 text-sm text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

const TEXTAREA_CLASS =
  "w-full rounded-xl bg-panel/70 px-3 py-2 text-sm leading-relaxed text-ink placeholder:text-muted/60 focus:outline-none focus:ring-2 focus:ring-accent/30";

const REMOVE_BUTTON_CLASS =
  "flex size-7 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-panel hover:text-ink";

const ADD_BUTTON_CLASS =
  "w-fit rounded-full px-2 py-0.5 text-[11px] text-muted transition-colors hover:bg-panel hover:text-ink disabled:opacity-30";

function CharCounter({ value, limit }: { value: number; limit: number }) {
  return (
    <span
      className={`shrink-0 text-[11px] tabular-nums ${
        value > limit ? "text-danger" : "text-muted/60"
      }`}
    >
      {value}/{limit}
    </span>
  );
}

function FieldError({ message }: { message: string | undefined }) {
  if (message === undefined) return null;
  return (
    <p role="alert" className="mt-1 text-[11px] leading-snug text-danger">
      {message}
    </p>
  );
}

interface TextAreaFieldProps {
  label: string;
  limit: number;
  value: string;
  placeholder: string;
  error?: string | undefined;
  onChange: (value: string) => void;
}

function TextAreaField({ label, limit, value, placeholder, error, onChange }: TextAreaFieldProps) {
  return (
    <label className="flex min-w-0 flex-col gap-1">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted">{label}</span>
        <CharCounter value={value.trim().length} limit={limit} />
      </span>
      <textarea
        aria-label={label}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        rows={4}
        className={`${TEXTAREA_CLASS} min-h-24 resize-y`}
      />
      <FieldError message={error} />
    </label>
  );
}

interface StringListEditorProps {
  label: string;
  maxEntries: number;
  entryLimit: number;
  entries: string[];
  placeholder: string;
  hint?: string;
  error: string | undefined;
  onChange: (entries: string[]) => void;
}

function StringListEditor({
  label,
  maxEntries,
  entryLimit,
  entries,
  placeholder,
  hint,
  error,
  onChange,
}: StringListEditorProps) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted">{label}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted/60">
          {entries.length}/{maxEntries}
        </span>
      </span>
      {hint !== undefined && <p className="text-[11px] leading-snug text-muted/60">{hint}</p>}
      {entries.map((entry, index) => (
        <div key={index} className="flex items-center gap-1.5">
          <input
            value={entry}
            aria-label={`${label} ${index + 1}`}
            placeholder={placeholder}
            onChange={(event) => onChange(replaceListEntry(entries, index, event.target.value))}
            className={INPUT_CLASS}
          />
          <CharCounter value={entry.trim().length} limit={entryLimit} />
          <button
            type="button"
            aria-label={`删除${label} ${index + 1}`}
            onClick={() => onChange(removeListEntry(entries, index))}
            className={REMOVE_BUTTON_CLASS}
          >
            ×
          </button>
        </div>
      ))}
      <button
        type="button"
        aria-label={`添加${label}`}
        disabled={entries.length >= maxEntries}
        onClick={() => onChange(appendListEntry(entries, "", maxEntries))}
        className={ADD_BUTTON_CLASS}
      >
        + 添加
      </button>
      <FieldError message={error} />
    </div>
  );
}

function DialogueEditor({
  form,
  errors,
  onChange,
}: {
  form: ProfileForm;
  errors: ProfileErrors;
  onChange: (form: ProfileForm) => void;
}) {
  const maxEntries = PROFILE_LIMITS.exampleDialogues;
  const dialogues = form.exampleDialogues;

  const writeDialogue = (index: number, patch: Partial<ProfileDialogueForm>) => {
    const current = dialogues[index];
    if (current === undefined) return;
    onChange({
      ...form,
      exampleDialogues: replaceListEntry(dialogues, index, {
        user: patch.user ?? current.user,
        assistant: patch.assistant ?? current.assistant,
      }),
    });
  };

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="flex items-baseline justify-between gap-2">
        <span className="text-xs text-muted">{PROFILE_FIELD_LABELS.exampleDialogues}</span>
        <span className="shrink-0 text-[11px] tabular-nums text-muted/60">
          {dialogues.length}/{maxEntries}
        </span>
      </span>
      {dialogues.map((dialogue, index) => (
        <div key={index} className="flex flex-col gap-1">
          <span className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted/60">第 {index + 1} 组</span>
            <button
              type="button"
              aria-label={`删除示例对话 ${index + 1}`}
              onClick={() =>
                onChange({ ...form, exampleDialogues: removeListEntry(dialogues, index) })
              }
              className={REMOVE_BUTTON_CLASS}
            >
              ×
            </button>
          </span>
          <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
            <TextAreaField
              label="用户台词"
              limit={PROFILE_LIMITS.exampleDialogueUser}
              value={dialogue.user}
              placeholder="用户会说什么"
              onChange={(value) => writeDialogue(index, { user: value })}
            />
            <TextAreaField
              label="角色台词"
              limit={PROFILE_LIMITS.exampleDialogueAssistant}
              value={dialogue.assistant}
              placeholder="TA 会怎么回"
              onChange={(value) => writeDialogue(index, { assistant: value })}
            />
          </div>
        </div>
      ))}
      <button
        type="button"
        aria-label="添加示例对话"
        disabled={dialogues.length >= maxEntries}
        onClick={() =>
          onChange({
            ...form,
            exampleDialogues: appendListEntry(dialogues, { user: "", assistant: "" }, maxEntries),
          })
        }
        className={ADD_BUTTON_CLASS}
      >
        + 添加一组
      </button>
      <FieldError message={errors.exampleDialogues} />
    </div>
  );
}

const SPEECH_RATES = [
  { key: "fragmentRate", label: "分段", max: 1, step: 0.05 },
  { key: "punctuationless", label: "省略句末标点", max: 1, step: 0.05 },
  { key: "emojiRate", label: "Emoji", max: 1, step: 0.05 },
  { key: "stickerRate", label: "贴纸", max: 1, step: 0.05 },
  { key: "typoRate", label: "偶发口误", max: 0.03, step: 0.005 },
] as const;

function SpeechEditor({
  value,
  onChange,
}: {
  value: SpeechProfile | undefined;
  onChange: (value: SpeechProfile | undefined) => void;
}) {
  return (
    <div className="mt-4 flex flex-col gap-3">
      <div className="flex items-center justify-between">
        <span className="text-xs text-muted">消息节奏</span>
        <button
          type="button"
          className={ADD_BUTTON_CLASS}
          onClick={() => onChange(value ? undefined : speechProfileSchema.parse({}))}
        >
          {value ? "恢复默认" : "自定义"}
        </button>
      </div>
      {value ? (
        <>
          <label className="flex items-center justify-between gap-2 text-xs text-muted">
            节奏
            <select
              aria-label="消息节奏"
              className={INPUT_CLASS}
              value={value.cadence}
              onChange={(event) =>
                onChange({
                  ...value,
                  cadence: speechProfileSchema.shape.cadence.parse(event.target.value),
                })
              }
            >
              <option value="bursty">轻快连发</option>
              <option value="measured">从容</option>
              <option value="slow">慢慢说</option>
            </select>
          </label>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {SPEECH_RATES.map(({ key, label, max, step }) => (
              <label key={key} className="flex items-center gap-3 text-xs text-muted">
                <span className="w-24 shrink-0">{label}</span>
                <input
                  aria-label={label}
                  type="range"
                  min={0}
                  max={max}
                  step={step}
                  value={value[key]}
                  onChange={(event) => onChange({ ...value, [key]: Number(event.target.value) })}
                  className="min-w-0 flex-1 accent-accent"
                />
                <output className="w-12 text-right tabular-nums">
                  {Math.round(value[key] * 1000) / 10}%
                </output>
              </label>
            ))}
          </div>
          <StringListEditor
            label="语气词"
            maxEntries={12}
            entryLimit={30}
            entries={value.fillers}
            placeholder="语气词"
            error={undefined}
            onChange={(fillers) => onChange({ ...value, fillers })}
          />
        </>
      ) : null}
    </div>
  );
}

export function ProfileEditor({ form, errors, totalChars, onChange }: ProfileEditorProps) {
  const overTotal = totalChars > PROFILE_TOTAL_MAX_CHARS;
  return (
    <section aria-label="深度资料" className="mt-8">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs text-muted">深度资料</p>
        <span
          className={`shrink-0 text-[11px] tabular-nums ${
            overTotal ? "text-danger" : "text-muted/60"
          }`}
        >
          合计 {totalChars}/{PROFILE_TOTAL_MAX_CHARS}
        </span>
      </div>
      <FieldError message={errors.total} />
      <SpeechEditor
        value={form.speech}
        onChange={(speech) => {
          const next = { ...form };
          if (speech) next.speech = speech;
          else delete next.speech;
          onChange(next);
        }}
      />
      <FieldError message={errors.speech} />
      <div className="mt-2 grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
        <TextAreaField
          label={PROFILE_FIELD_LABELS.longDescription}
          limit={PROFILE_LIMITS.longDescription}
          value={form.longDescription}
          placeholder="经历、气质、在意的事…"
          error={errors.longDescription}
          onChange={(value) => onChange({ ...form, longDescription: value })}
        />
        <TextAreaField
          label={PROFILE_FIELD_LABELS.speechStyle}
          limit={PROFILE_LIMITS.speechStyle}
          value={form.speechStyle}
          placeholder="口头禅、语速、称呼…"
          error={errors.speechStyle}
          onChange={(value) => onChange({ ...form, speechStyle: value })}
        />
        <TextAreaField
          label={PROFILE_FIELD_LABELS.relationships}
          limit={PROFILE_LIMITS.relationships}
          value={form.relationships}
          placeholder="与「你」的关系、共同经历…"
          error={errors.relationships}
          onChange={(value) => onChange({ ...form, relationships: value })}
        />
        <TextAreaField
          label={PROFILE_FIELD_LABELS.worldSetting}
          limit={PROFILE_LIMITS.worldSetting}
          value={form.worldSetting}
          placeholder="故事发生的世界…"
          error={errors.worldSetting}
          onChange={(value) => onChange({ ...form, worldSetting: value })}
        />
      </div>
      <div className="mt-4 grid grid-cols-1 gap-x-4 gap-y-3 lg:grid-cols-3">
        <StringListEditor
          label={PROFILE_FIELD_LABELS.greetingVariants}
          maxEntries={PROFILE_LIMITS.greetingVariants}
          entryLimit={PROFILE_LIMITS.greetingVariant}
          entries={form.greetingVariants}
          placeholder="开场白"
          error={errors.greetingVariants}
          onChange={(entries) => onChange({ ...form, greetingVariants: entries })}
        />
        <StringListEditor
          label={PROFILE_FIELD_LABELS.quirks}
          maxEntries={PROFILE_LIMITS.quirks}
          entryLimit={PROFILE_LIMITS.quirk}
          entries={form.quirks}
          placeholder="小习惯"
          error={errors.quirks}
          onChange={(entries) => onChange({ ...form, quirks: entries })}
        />
        <StringListEditor
          label={PROFILE_FIELD_LABELS.stickerPacks}
          maxEntries={PROFILE_LIMITS.stickerPacks}
          entryLimit={PROFILE_LIMITS.stickerPack}
          entries={form.stickerPacks}
          placeholder="贴纸包名称"
          hint="同名贴纸包可在多个角色间复用"
          error={errors.stickerPacks}
          onChange={(entries) => onChange({ ...form, stickerPacks: entries })}
        />
      </div>
      <div className="mt-4">
        <DialogueEditor form={form} errors={errors} onChange={onChange} />
      </div>
    </section>
  );
}

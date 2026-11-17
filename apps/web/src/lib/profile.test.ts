import { characterProfileSchema } from "@secho/contracts";
import type { CharacterProfile } from "@secho/contracts";
import { describe, expect, it } from "vitest";
import {
  PROFILE_LIMITS,
  PROFILE_TOTAL_MAX_CHARS,
  appendListEntry,
  countProfileChars,
  emptyProfileForm,
  hasProfileErrors,
  isProfileDirty,
  profileFormToContent,
  profileToForm,
  removeListEntry,
  replaceListEntry,
  validateProfileForm,
  type ProfileForm,
} from "./profile.ts";

const EMPTY_PROFILE: CharacterProfile = {
  greetingVariants: [],
  quirks: [],
  exampleDialogues: [],
  stickerPacks: [],
};

const FULL_PROFILE: CharacterProfile = {
  longDescription: "在海边小城长大，习惯把心事写进旧书页。",
  speechStyle: "语速慢，句尾常带「诶」。",
  relationships: "与你是认识三年的同桌。",
  worldSetting: "临海的普通高中，夏天有很长的蝉鸣。",
  greetingVariants: ["你来了。", "今天也一起回去吗？"],
  quirks: ["下雨天在门口放一把伞", "把客人留下的书签收进铁盒"],
  exampleDialogues: [{ user: "在吗", assistant: "在的，等你很久了。" }],
  stickerPacks: ["secho_books", "secho_rain"],
};

function formWith(patch: Partial<ProfileForm>): ProfileForm {
  return { ...emptyProfileForm(), ...patch };
}

describe("emptyProfileForm", () => {
  it("所有文本为空、数组为空", () => {
    expect(emptyProfileForm()).toEqual({
      longDescription: "",
      speechStyle: "",
      relationships: "",
      worldSetting: "",
      greetingVariants: [],
      quirks: [],
      exampleDialogues: [],
      stickerPacks: [],
    });
  });

  it("每次返回独立数组", () => {
    const first = emptyProfileForm();
    first.quirks.push("习惯");
    expect(emptyProfileForm().quirks).toEqual([]);
  });
});

describe("profileToForm", () => {
  it("从 DTO 恢复全部字段", () => {
    expect(profileToForm(FULL_PROFILE)).toEqual({
      longDescription: FULL_PROFILE.longDescription,
      speechStyle: FULL_PROFILE.speechStyle,
      relationships: FULL_PROFILE.relationships,
      worldSetting: FULL_PROFILE.worldSetting,
      greetingVariants: ["你来了。", "今天也一起回去吗？"],
      quirks: ["下雨天在门口放一把伞", "把客人留下的书签收进铁盒"],
      exampleDialogues: [{ user: "在吗", assistant: "在的，等你很久了。" }],
      stickerPacks: ["secho_books", "secho_rain"],
    });
  });

  it("null 资料得到空表单", () => {
    expect(profileToForm(null)).toEqual(emptyProfileForm());
  });

  it("复制数组与对话对象，不共享引用", () => {
    const form = profileToForm(FULL_PROFILE);
    form.greetingVariants.push("新开场白");
    const [dialogue] = form.exampleDialogues;
    if (dialogue === undefined) throw new Error("缺少示例对话");
    dialogue.user = "改过的用户台词";
    expect(FULL_PROFILE.greetingVariants).toEqual(["你来了。", "今天也一起回去吗？"]);
    expect(FULL_PROFILE.exampleDialogues[0]?.user).toBe("在吗");
  });
});

describe("profileFormToContent", () => {
  it("在编辑表单中保留结构化交往偏好与对话对象资料", () => {
    const profile: CharacterProfile = {
      ...FULL_PROFILE,
      pragmatics: {
        register: "称对方阿良良木，平声、少敬语。",
        strategies: [
          {
            id: "deadpan-hit",
            when: "对方故意挑衅",
            example: "我没有用订书机订你算我手下留情。",
          },
        ],
        rhetoric: "把对方的词按字面理解，再推到荒唐的方向。",
        slang: "关系够熟时才用。",
        repair: "说过头就直接承认。",
      },
      counterpart: {
        name: "阿良良木历",
        address: "阿良良木",
        sharedKnowledge: "同班同学，已经交往。",
        userVoice: ["今天真是够了。"],
      },
    };
    const content = profileFormToContent(profileToForm(profile));

    expect(content.pragmatics).toEqual(profile.pragmatics);
    expect(content.counterpart).toEqual(profile.counterpart);
    expect(characterProfileSchema.safeParse(content).success).toBe(true);
  });

  it("trim 文本并省略空文本字段", () => {
    expect(
      profileFormToContent(
        formWith({ longDescription: "  长描述  ", speechStyle: "   ", relationships: "\n" }),
      ),
    ).toEqual({
      greetingVariants: [],
      quirks: [],
      exampleDialogues: [],
      stickerPacks: [],
      longDescription: "长描述",
    });
  });

  it("贴纸包去空并去重，保留首次出现的顺序", () => {
    const content = profileFormToContent(
      formWith({ stickerPacks: [" secho_books ", "", "secho_rain", "secho_books", "  "] }),
    );
    expect(content.stickerPacks).toEqual(["secho_books", "secho_rain"]);
  });

  it("开场白与小习惯去掉空行并 trim", () => {
    const content = profileFormToContent(
      formWith({ greetingVariants: [" 你来了 ", "  "], quirks: [" 放伞 ", ""] }),
    );
    expect(content.greetingVariants).toEqual(["你来了"]);
    expect(content.quirks).toEqual(["放伞"]);
  });

  it("丢弃用户与角色都空的示例对话，保留只有一侧的对话", () => {
    const content = profileFormToContent(
      formWith({
        exampleDialogues: [
          { user: " ", assistant: "" },
          { user: " 在吗 ", assistant: " 在的 " },
          { user: "只有用户", assistant: " " },
        ],
      }),
    );
    expect(content.exampleDialogues).toEqual([
      { user: "在吗", assistant: "在的" },
      { user: "只有用户", assistant: "" },
    ]);
  });
});

describe("countProfileChars", () => {
  it("统计文档中所有字符串长度（trim 后）", () => {
    const content = profileFormToContent(
      formWith({
        longDescription: "  长  ",
        speechStyle: "风格",
        greetingVariants: ["早"],
        quirks: ["习惯"],
        exampleDialogues: [{ user: "问", assistant: "答" }],
        stickerPacks: ["pack"],
      }),
    );
    expect(countProfileChars(content)).toBe(1 + 2 + 1 + 2 + 1 + 1 + 4);
  });

  it("与 contracts 合计上限一致：总字符达标时通过，超过时报总错误", () => {
    expect(PROFILE_TOTAL_MAX_CHARS).toBe(30_000);
    const exactly = formWith({
      longDescription: "a".repeat(PROFILE_LIMITS.longDescription),
      relationships: "c".repeat(PROFILE_LIMITS.relationships),
      worldSetting: "d".repeat(PROFILE_LIMITS.worldSetting),
    });
    expect(validateProfileForm(exactly).errors.total).toBeUndefined();

    const over = formWith({ ...exactly, greetingVariants: ["e"] });
    const result = validateProfileForm(over);
    expect(result.profile).toBeNull();
    expect(result.errors.total).toContain(String(PROFILE_TOTAL_MAX_CHARS));
    expect(result.errors.total).toContain(String(PROFILE_TOTAL_MAX_CHARS + 1));
  });
});

describe("validateProfileForm", () => {
  it("空表单保存为 null 且没有错误", () => {
    expect(validateProfileForm(emptyProfileForm())).toEqual({ profile: null, errors: {} });
  });

  it("仅空白的表单保存为 null", () => {
    const result = validateProfileForm(
      formWith({ longDescription: "  ", quirks: [" "], stickerPacks: ["  "] }),
    );
    expect(result).toEqual({ profile: null, errors: {} });
  });

  it("有内容时返回规范化 profile", () => {
    const result = validateProfileForm(
      formWith({ speechStyle: " 慢慢说 ", stickerPacks: [" secho_books "] }),
    );
    expect(result.errors).toEqual({});
    expect(result.profile).toEqual({
      ...EMPTY_PROFILE,
      speechStyle: "慢慢说",
      stickerPacks: ["secho_books"],
    });
  });

  it("单字段超限时给字段中文错误并阻止保存", () => {
    const result = validateProfileForm(
      formWith({ longDescription: "a".repeat(PROFILE_LIMITS.longDescription + 1) }),
    );
    expect(result.profile).toBeNull();
    expect(result.errors.longDescription).toContain(String(PROFILE_LIMITS.longDescription));
    expect(hasProfileErrors(result.errors)).toBe(true);
  });

  it("数组条数超限时给字段错误", () => {
    const result = validateProfileForm(
      formWith({ greetingVariants: Array<string>(PROFILE_LIMITS.greetingVariants + 1).fill("早") }),
    );
    expect(result.profile).toBeNull();
    expect(result.errors.greetingVariants).toContain(String(PROFILE_LIMITS.greetingVariants));
  });

  it("开场白单条超限时错误带序号", () => {
    const result = validateProfileForm(
      formWith({
        greetingVariants: ["正常", "a".repeat(PROFILE_LIMITS.greetingVariant + 1)],
      }),
    );
    expect(result.errors.greetingVariants).toContain("第 2 条");
    expect(result.errors.greetingVariants).toContain(String(PROFILE_LIMITS.greetingVariant));
  });

  it("示例对话里单侧台词超限时错误带组序号", () => {
    const result = validateProfileForm(
      formWith({
        exampleDialogues: [
          { user: "你好", assistant: "在的" },
          { user: "a".repeat(PROFILE_LIMITS.exampleDialogueUser + 1), assistant: "在的" },
        ],
      }),
    );
    expect(result.errors.exampleDialogues).toContain("第 2 组");
    expect(result.errors.exampleDialogues).toContain(String(PROFILE_LIMITS.exampleDialogueUser));
  });

  it("贴纸包名称超限时给字段错误", () => {
    const result = validateProfileForm(
      formWith({ stickerPacks: ["a".repeat(PROFILE_LIMITS.stickerPack + 1)] }),
    );
    expect(result.errors.stickerPacks).toContain(String(PROFILE_LIMITS.stickerPack));
  });

  it("校验结果与 contracts characterProfileSchema 对齐（干净数据）", () => {
    const result = validateProfileForm(profileToForm(FULL_PROFILE));
    expect(hasProfileErrors(result.errors)).toBe(false);
    expect(result.profile).toEqual(FULL_PROFILE);
  });
});

describe("字段上限与 contracts 一致", () => {
  it("文本字段：上限值通过、加一字失败", () => {
    const cases = [
      { key: "longDescription", limit: PROFILE_LIMITS.longDescription },
      { key: "speechStyle", limit: PROFILE_LIMITS.speechStyle },
      { key: "relationships", limit: PROFILE_LIMITS.relationships },
      { key: "worldSetting", limit: PROFILE_LIMITS.worldSetting },
    ] as const;
    for (const { key, limit } of cases) {
      expect(validateProfileForm(formWith({ [key]: "a".repeat(limit) })).errors).toEqual({});
      expect(
        validateProfileForm(formWith({ [key]: "a".repeat(limit + 1) })).errors[key],
      ).toBeDefined();
    }
    expect(
      validateProfileForm(
        formWith({ greetingVariants: ["a".repeat(PROFILE_LIMITS.greetingVariant)] }),
      ).errors,
    ).toEqual({});
    expect(
      validateProfileForm(
        formWith({ greetingVariants: ["a".repeat(PROFILE_LIMITS.greetingVariant + 1)] }),
      ).errors.greetingVariants,
    ).toBeDefined();
    expect(
      validateProfileForm(formWith({ quirks: ["a".repeat(PROFILE_LIMITS.quirk)] })).errors,
    ).toEqual({});
    expect(
      validateProfileForm(formWith({ quirks: ["a".repeat(PROFILE_LIMITS.quirk + 1)] })).errors
        .quirks,
    ).toBeDefined();
    expect(
      validateProfileForm(
        formWith({
          exampleDialogues: [
            {
              user: "a".repeat(PROFILE_LIMITS.exampleDialogueUser),
              assistant: "b".repeat(PROFILE_LIMITS.exampleDialogueAssistant),
            },
          ],
        }),
      ).errors,
    ).toEqual({});
    expect(
      validateProfileForm(
        formWith({
          exampleDialogues: [
            { user: "a".repeat(PROFILE_LIMITS.exampleDialogueUser + 1), assistant: "b" },
          ],
        }),
      ).errors.exampleDialogues,
    ).toBeDefined();
    expect(
      validateProfileForm(formWith({ stickerPacks: ["a".repeat(PROFILE_LIMITS.stickerPack)] }))
        .errors,
    ).toEqual({});
    expect(
      validateProfileForm(formWith({ stickerPacks: ["a".repeat(PROFILE_LIMITS.stickerPack + 1)] }))
        .errors.stickerPacks,
    ).toBeDefined();
  });

  it("数组条数：上限值通过、超一条失败", () => {
    expect(
      validateProfileForm(
        formWith({ greetingVariants: Array<string>(PROFILE_LIMITS.greetingVariants).fill("早") }),
      ).errors,
    ).toEqual({});
    expect(
      validateProfileForm(
        formWith({
          greetingVariants: Array<string>(PROFILE_LIMITS.greetingVariants + 1).fill("早"),
        }),
      ).errors.greetingVariants,
    ).toBeDefined();
    expect(
      validateProfileForm(
        formWith({
          exampleDialogues: Array.from({ length: PROFILE_LIMITS.exampleDialogues }, () => ({
            user: "问",
            assistant: "答",
          })),
        }),
      ).errors,
    ).toEqual({});
    expect(
      validateProfileForm(
        formWith({
          exampleDialogues: Array.from({ length: PROFILE_LIMITS.exampleDialogues + 1 }, () => ({
            user: "问",
            assistant: "答",
          })),
        }),
      ).errors.exampleDialogues,
    ).toBeDefined();
    expect(
      validateProfileForm(
        formWith({
          stickerPacks: ["secho_a", "secho_b", "secho_c"].slice(0, PROFILE_LIMITS.stickerPacks),
        }),
      ).errors,
    ).toEqual({});
    expect(
      validateProfileForm(formWith({ stickerPacks: ["secho_a", "secho_b", "secho_c", "secho_d"] }))
        .errors.stickerPacks,
    ).toBeDefined();
  });
});

describe("isProfileDirty", () => {
  it("空表单与 null 资料一致", () => {
    expect(isProfileDirty(emptyProfileForm(), null)).toBe(false);
  });

  it("仅空白差异不算修改", () => {
    expect(isProfileDirty(formWith({ speechStyle: "  慢慢说 " }), FULL_PROFILE)).toBe(true);
    expect(
      isProfileDirty(profileToForm(FULL_PROFILE), {
        ...FULL_PROFILE,
        speechStyle: `  ${FULL_PROFILE.speechStyle}  `,
      }),
    ).toBe(false);
  });

  it("修改任意字段后 dirty", () => {
    expect(isProfileDirty(formWith({ quirks: ["新习惯"] }), null)).toBe(true);
    expect(
      isProfileDirty(
        formWith({ exampleDialogues: [{ user: "在吗", assistant: "不在" }] }),
        FULL_PROFILE,
      ),
    ).toBe(true);
  });

  it("有序内容一致时不算修改", () => {
    expect(isProfileDirty(profileToForm(FULL_PROFILE), FULL_PROFILE)).toBe(false);
  });
});

describe("列表增删", () => {
  it("达到上限后不再追加", () => {
    let dialogues: { user: string; assistant: string }[] = [];
    for (let index = 0; index < PROFILE_LIMITS.exampleDialogues + 3; index += 1) {
      dialogues = appendListEntry(
        dialogues,
        { user: `问${index}`, assistant: `答${index}` },
        PROFILE_LIMITS.exampleDialogues,
      );
    }
    expect(dialogues).toHaveLength(PROFILE_LIMITS.exampleDialogues);
  });

  it("示例对话可增加、替换、删除", () => {
    const added = appendListEntry(
      [{ user: "在吗", assistant: "在的" }],
      { user: "", assistant: "" },
      PROFILE_LIMITS.exampleDialogues,
    );
    expect(added).toEqual([
      { user: "在吗", assistant: "在的" },
      { user: "", assistant: "" },
    ]);
    const replaced = replaceListEntry(added, 1, { user: "今天有空吗", assistant: "有" });
    expect(replaced[1]).toEqual({ user: "今天有空吗", assistant: "有" });
    expect(removeListEntry(replaced, 0)).toEqual([{ user: "今天有空吗", assistant: "有" }]);
  });

  it("删除越界索引时保持列表内容", () => {
    expect(removeListEntry(["a", "b"], 5)).toEqual(["a", "b"]);
  });
});

describe("speech form persistence", () => {
  it("round trips rate settings and counts only filler text toward the profile budget", () => {
    const profile = characterProfileSchema.parse({
      speech: { cadence: "bursty", fragmentRate: 0.8, fillers: ["诶", "你听我说"] },
    });
    const form = profileToForm(profile);
    expect(validateProfileForm(form).profile).toEqual(profile);
    expect(countProfileChars(profileFormToContent(form))).toBe(5);
    expect(isProfileDirty(form, profile)).toBe(false);
  });
});

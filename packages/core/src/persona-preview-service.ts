import type {
  AttributeDefinition,
  PreviewPersonaInput,
  PreviewPersonaResult,
} from "@secho/contracts";
import { ChatServiceError } from "./errors.ts";
import type { CharacterRecord, CharacterVersion } from "./entities.ts";
import type {
  CharacterRepository,
  ChatModelConfig,
  Clock,
  LlmProviderResolver,
  PromptComposer,
  UserCharacterAddressRepository,
} from "./ports.ts";

export interface PersonaPreviewDependencies {
  characters: CharacterRepository;
  addresses: UserCharacterAddressRepository;
  composer: PromptComposer;
  llmResolver: LlmProviderResolver;
  attributeDefinitions: AttributeDefinition[];
  model: ChatModelConfig;
  clock: Clock;
}

export class PersonaPreviewService {
  private readonly deps: PersonaPreviewDependencies;

  constructor(deps: PersonaPreviewDependencies) {
    this.deps = deps;
  }

  async preview(
    ownerId: string,
    characterId: string,
    input: PreviewPersonaInput,
  ): Promise<PreviewPersonaResult> {
    const character = await this.deps.characters.findById(characterId);
    if (!character || character.ownerId !== ownerId)
      throw new ChatServiceError("character_not_found", "角色不存在");
    const version = await this.deps.characters.findVersion(character.currentVersionId);
    if (!version || version.characterId !== characterId)
      throw new ChatServiceError("version_not_found", "角色版本不存在");
    const scenario = input.scenario ?? "你好，初次见面。";
    const address = await this.deps.addresses.findByUserAndCharacter(ownerId, characterId);
    const draftVersion: CharacterVersion = { ...version, attributeWeights: input.attributeWeights };
    const draftCharacter: CharacterRecord = { ...character, currentVersion: draftVersion };
    const runtime = await this.deps.llmResolver.resolve(ownerId);
    const compiled = this.deps.composer.compose({
      character: draftCharacter,
      attributeDefinitions: this.deps.attributeDefinitions,
      loreEntries: [],
      userAddress: address?.address ?? null,
      memories: [],
      relationship: null,
      attributeAdaptations: {},
      history: [],
      currentMessage: {
        id: "preview-message",
        conversationId: "preview",
        parentId: null,
        senderType: "user",
        senderId: ownerId,
        content: scenario,
        promptSnapshotId: null,
        createdAt: this.deps.clock.now(),
      },
      channel: "web",
      mode: "companion",
      dialoguePolicyMode: "direct",
      model: runtime.model,
      contextWindow: this.deps.model.contextWindow,
      reservedOutput: this.deps.model.reservedOutput,
    });
    const result = await runtime.provider.generateText({
      model: runtime.model,
      system: compiled.system,
      messages: [{ role: "user", content: scenario }],
      temperature: this.deps.model.temperature,
      maxOutputTokens: 160,
    });
    return { attributePlan: compiled.attributePlan, reply: result.text.trim() };
  }
}

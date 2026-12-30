import type { AddonError, AddonInfo, JobInfo, Message, Settings } from '../../shared/types';
import type { ContextInfo } from '../core/context';
import type { CommandInfo } from '../../shared/commands';
import { inTransaction } from '../core/db';
import { type ChatMsg, chatOnce, embed, synthesize, transcribe } from '../core/llm';
import type { SettingsService } from '../core/settings';
import type { Store } from '../core/store';
import { StopReply } from './api';
import type {
  AddonCommand,
  AddonContext,
  AddonHooks,
  AddonModule,
  GenerationEvent,
  HistoryMessage,
  PromptContext,
  PromptSection,
  ToolSpec,
} from './api';
import { JobQueue } from './jobs';

export interface HostDeps {
  store: Store;
  settings: SettingsService;
  context: ContextInfo;
  emit: (channel: string, payload: unknown) => void;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}

interface ActiveAddon {
  module: AddonModule;
  hooks: AddonHooks;
  handlers: Map<string, (args: unknown) => unknown | Promise<unknown>>;
}

const MAX_ERRORS = 100;

export class AddonHost {
  readonly jobs: JobQueue;
  private active = new Map<string, ActiveAddon>();
  private services = new Map<string, { owner: string; implementation: unknown }>();
  private errorLog: AddonError[] = [];
  private slashCommands = new Map<string, { owner: string; command: AddonCommand }>();
  private toolSpecs = new Map<string, { owner: string; tool: ToolSpec }>();
  private listeners = new Map<string, { owner: string; listener: (payload: unknown) => void }[]>();

  constructor(
    private deps: HostDeps,
    private modules: AddonModule[],
  ) {
    this.jobs = new JobQueue(
      (jobs: JobInfo[]) => deps.emit('jobs', jobs),
      (job, error) => this.fail(job.key.split(':')[0], `job ${job.key}`, error),
    );
  }

  private isEnabled(module: AddonModule): boolean {
    if (module.manifest.canDisable === false) return true;
    return this.deps.settings.get().addonsEnabled[module.manifest.id] ?? module.manifest.defaultEnabled;
  }

  // Registers enabled addons so each comes after the addons it requires.
  start(): void {
    this.active.clear();
    this.services.clear();
    this.listeners.clear();
    this.slashCommands.clear();
    this.toolSpecs.clear();
    const pending = this.modules.filter((module) => this.isEnabled(module));
    let progressed = true;
    while (pending.length && progressed) {
      progressed = false;
      for (const module of [...pending]) {
        if (!(module.manifest.requires ?? []).every((id) => this.active.has(id))) continue;
        pending.splice(pending.indexOf(module), 1);
        progressed = true;
        this.activate(module);
      }
    }
  }

  private activate(module: AddonModule): void {
    const id = module.manifest.id;
    const handlers = new Map<string, (args: unknown) => unknown | Promise<unknown>>();
    try {
      const hooks = module.register(this.contextFor(id, handlers)) ?? {};
      this.active.set(id, { module, hooks, handlers });
    } catch (error) {
      this.fail(id, 'register', error);
    }
  }

  private contextFor(id: string, handlers: ActiveAddon['handlers']): AddonContext {
    const { store, settings, context } = this.deps;
    const fetchImpl = this.deps.fetchImpl ?? fetch;
    const modelFor = (role: 'main' | 'background') => {
      const all = settings.get();
      return role === 'background' ? all.backgroundModel || all.model : all.model;
    };
    return {
      id,
      store,
      log: (message) => (this.deps.log ?? console.log)(`[${id}] ${message}`),
      fetch: fetchImpl,
      settings: {
        all: () => settings.get(),
        get: <T extends Record<string, unknown>>(defaults: T): T => ({ ...defaults, ...(settings.get().addonSettings[id] ?? {}) }) as T,
        set: (patch) => {
          settings.save({ addonSettings: { [id]: { ...(settings.get().addonSettings[id] ?? {}), ...patch } } });
        },
      },
      llm: {
        config: () => context.config(),
        model: modelFor,
        chat: async (role, messages: ChatMsg[], options = {}) => {
          const model = modelFor(role) || (await context.loadedModel());
          if (!model) throw new Error('No model selected');
          const live = { reasoning: '', text: '' };
          const report = options.onProgress;
          return chatOnce(
            context.config(),
            {
              model,
              messages,
              temperature: options.temperature,
              maxTokens: options.maxTokens,
              reasoningEffort: settings.get().thinking === 'off' ? 'none' : undefined,
              ...(report ? { onReasoning: (piece: string) => { live.reasoning += piece; report(live); }, onText: (piece: string) => { live.text += piece; report(live); } } : {}),
            },
            fetchImpl,
          );
        },
        embed: (model, input) => embed(context.config(), model, input, fetchImpl),
        models: () => context.models(),
        transcribe: (model, audio, mime) => transcribe(context.config(), model, audio, mime, fetchImpl),
        synthesize: (model, voice, input) => synthesize(context.config(), model, voice, input, fetchImpl),
        contextTokens: async () => context.tokens(modelFor('main') || (await context.loadedModel()) || ''),
      },
      services: {
        provide: (name, implementation) => {
          this.services.set(name, { owner: id, implementation });
        },
        use: <T>(name: string) => this.services.get(name)?.implementation as T | undefined,
      },
      jobs: { enqueue: (job) => this.jobs.enqueue({ ...job, key: `${id}:${job.key}` }) },
      addons: {
        available: (other) => this.active.has(other),
        call: (other, verb, args) => this.call(other, verb, args),
      },
      events: {
        emit: (name, payload) => this.publish(`${id}:${name}`, payload),
        on: (name, listener) => {
          const list = this.listeners.get(name) ?? [];
          list.push({ owner: id, listener });
          this.listeners.set(name, list);
        },
      },
      commands: {
        register: (command) => {
          const name = command.name.toLowerCase();
          if (/^\w+$/.test(name)) this.slashCommands.set(name, { owner: id, command: { ...command, name } });
        },
      },
      tools: {
        register: (tool) => {
          if (/^[\w-]{1,64}$/.test(tool.name) && !this.toolSpecs.has(tool.name)) this.toolSpecs.set(tool.name, { owner: id, tool });
        },
      },
      ipc: { handle: (verb, handler) => void handlers.set(verb, handler) },
      notify: {
        threadChanged: (threadId) => this.deps.emit('thread-changed', threadId),
        progress: (key, progress) => this.deps.emit('addon-progress', { addonId: id, key, ...progress }),
      },
      migrate: (statements) => {
        const row = store.db.prepare('SELECT schema_version FROM addon_state WHERE id = ?').get(id) as { schema_version: number } | undefined;
        for (let version = row?.schema_version ?? 0; version < statements.length; version++) {
          inTransaction(store.db, () => {
            store.db.exec(statements[version]);
            store.db
              .prepare('INSERT INTO addon_state (id, schema_version) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET schema_version = excluded.schema_version')
              .run(id, version + 1);
          });
        }
      },
    };
  }

  // Delivers to the addons listening and to the renderer. A listener that throws is logged and does not stop the others.
  publish(name: string, payload?: unknown): void {
    this.deps.emit('addon-event', { name, payload });
    for (const { owner, listener } of this.listeners.get(name) ?? []) {
      try {
        const result = listener(payload) as unknown;
        if (result instanceof Promise) result.catch((error) => this.fail(owner, `event ${name}`, error));
      } catch (error) {
        this.fail(owner, `event ${name}`, error);
      }
    }
  }

  private fail(addonId: string, hook: string, error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    this.errorLog.push({ addonId, hook, message, at: Date.now() });
    if (this.errorLog.length > MAX_ERRORS) this.errorLog.shift();
    (this.deps.log ?? console.error)(`[${addonId}] ${hook} failed: ${message}`);
  }

  errors(): AddonError[] {
    return [...this.errorLog];
  }

  list(): AddonInfo[] {
    return this.modules.map((module) => {
      const { manifest } = module;
      return {
        id: manifest.id,
        name: manifest.name,
        description: manifest.description,
        version: manifest.version,
        canDisable: manifest.canDisable !== false,
        enabled: this.isEnabled(module),
        available: this.active.has(manifest.id),
        requires: manifest.requires ?? [],
      };
    });
  }

  setEnabled(id: string, enabled: boolean): Settings {
    const module = this.modules.find((candidate) => candidate.manifest.id === id);
    if (!module) throw new Error(`Unknown addon ${id}`);
    if (module.manifest.canDisable === false) throw new Error(`${module.manifest.name} cannot be disabled`);
    const saved = this.deps.settings.save({ addonsEnabled: { [id]: enabled } });
    this.start();
    return saved;
  }

  private async each<K extends keyof AddonHooks>(hook: K, run: (hooks: AddonHooks, id: string) => Promise<void> | void): Promise<void> {
    for (const [id, addon] of this.active) {
      if (!addon.hooks[hook]) continue;
      try {
        await run(addon.hooks, id);
      } catch (error) {
        this.fail(id, hook, error);
      }
    }
  }

  async sections(context: PromptContext): Promise<PromptSection[]> {
    const sections: PromptSection[] = [];
    await this.each('promptSections', async (hooks) => {
      sections.push(...((await hooks.promptSections?.(context)) ?? []));
    });
    return sections;
  }

  async transformHistory(context: PromptContext, history: HistoryMessage[]): Promise<HistoryMessage[]> {
    let current = history;
    await this.each('transformHistory', async (hooks) => {
      current = (await hooks.transformHistory?.(context, current)) ?? current;
    });
    return current;
  }

  async fit(context: PromptContext, history: HistoryMessage[], budgetTokens: number): Promise<HistoryMessage[]> {
    for (const [id, addon] of this.active) {
      if (!addon.hooks.contextFit) continue;
      try {
        return await addon.hooks.contextFit(context, history, budgetTokens);
      } catch (error) {
        this.fail(id, 'contextFit', error);
      }
    }
    return history;
  }

  async beforeGenerate(event: Pick<GenerationEvent, 'threadId' | 'messageId'>): Promise<void> {
    let stop: StopReply | null = null;
    await this.each('beforeGenerate', async (hooks) => {
      try {
        await hooks.beforeGenerate?.(event);
      } catch (error) {
        if (error instanceof StopReply) stop = error;
        throw error;
      }
    });
    if (stop) throw stop;
  }

  displayText(message: Message): string | null {
    for (const [id, addon] of this.active) {
      try {
        const text = addon.hooks.displayText?.(message) ?? null;
        if (text !== null) return text;
      } catch (error) {
        this.fail(id, 'displayText', error);
      }
    }
    return null;
  }

  async afterGenerate(event: GenerationEvent): Promise<void> {
    this.publish('core:reply', event);
    await this.each('afterGenerate', async (hooks) => {
      await hooks.afterGenerate?.(event);
    });
  }

  commands(): CommandInfo[] {
    return [...this.slashCommands.values()].map(({ command: { name, usage, help, bare } }) => ({ name, usage, help, bare }));
  }

  async runCommand(name: string, args: string, info: { threadId: number; pipe: string }): Promise<string | void> {
    const entry = this.slashCommands.get(name);
    if (!entry) throw new Error(`Unknown command /${name}`);
    try {
      return await entry.command.run(args, info);
    } catch (error) {
      this.fail(entry.owner, `command /${name}`, error);
      throw error;
    }
  }

  tools(): ToolSpec[] {
    return [...this.toolSpecs.values()].map((entry) => entry.tool);
  }

  async runTool(name: string, args: Record<string, unknown>, info: Parameters<ToolSpec['run']>[1]): Promise<string> {
    const entry = this.toolSpecs.get(name);
    if (!entry) throw new Error(`Unknown tool ${name}`);
    try {
      return String(await entry.tool.run(args, info));
    } catch (error) {
      this.fail(entry.owner, `tool ${name}`, error);
      throw error;
    }
  }

  async call(id: string, verb: string, args: unknown): Promise<unknown> {
    const handler = this.active.get(id)?.handlers.get(verb);
    if (!handler) throw new Error(`Addon ${id} has no handler "${verb}"`);
    try {
      return await handler(args);
    } catch (error) {
      this.fail(id, `ipc ${verb}`, error);
      throw error;
    }
  }
}

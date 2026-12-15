type Listener = (payload: unknown) => void;

const listeners = new Map<string, Set<Listener>>();
const services = new Map<string, { owner: string; implementation: unknown }>();

// Events between components and addon UIs. Names from the main side arrive as `<addon id>:<name>`; renderer ones use the same shape.
export const bus = {
  on(name: string, listener: Listener): () => void {
    const set = listeners.get(name) ?? new Set();
    set.add(listener);
    listeners.set(name, set);
    return () => void set.delete(listener);
  },
  emit(name: string, payload?: unknown): void {
    for (const listener of [...(listeners.get(name) ?? [])]) {
      try {
        listener(payload);
      } catch (error) {
        console.error(`Listener of ${name} failed`, error);
      }
    }
  },
};

// Objects a component or an addon UI offers to the others, looked up by name when needed.
export const uiServices = {
  provide(owner: string, name: string, implementation: unknown): void {
    services.set(name, { owner, implementation });
  },
  use<T>(name: string): T | undefined {
    return services.get(name)?.implementation as T | undefined;
  },
};

import { type ComponentType, createContext, type ReactNode, useContext } from 'react';
import type { SlotName, SlotProps, UiRegistry } from '../shared/addonUi';
import type { AddonInfo } from '../shared/types';
import { bus, uiServices } from './bus';

interface Entry {
  addonId: string;
  name: SlotName;
  component: ComponentType<never>;
}

const entries: Entry[] = [];

export function registryFor(addonId: string): UiRegistry {
  return {
    events: { on: bus.on, emit: (name, payload) => bus.emit(`${addonId}:${name}`, payload) },
    services: { provide: (name, implementation) => uiServices.provide(addonId, name, implementation), use: uiServices.use },
    call: (id, verb, args) => window.simpletavern.addons.call(id, verb, args),
    slot: (name, component) => {
      entries.push({ addonId, name, component: component as ComponentType<never> });
    },
  };
}

type UiModule = { registerUi?: (ui: UiRegistry) => void };

// Each addon folder may have a ui.tsx exporting registerUi.
export function registerAddonUis(): void {
  const modules = import.meta.glob<UiModule>('../addons/*/ui.tsx', { eager: true });
  for (const [path, module] of Object.entries(modules)) {
    const id = path.split('/').at(-2) as string;
    module.registerUi?.(registryFor(id));
  }
}

export const AddonsContext = createContext<AddonInfo[]>([]);

export function Slot<N extends SlotName>({
  name,
  addonId,
  props,
}: {
  name: N;
  addonId?: string;
  props: SlotProps[N];
}): ReactNode {
  const addons = useContext(AddonsContext);
  const active = new Set(addons.filter((addon) => addon.enabled && addon.available).map((addon) => addon.id));
  return entries
    .filter((entry) => entry.name === name && active.has(entry.addonId) && (!addonId || entry.addonId === addonId))
    .map((entry) => {
      const Component = entry.component as ComponentType<SlotProps[N]>;
      return <Component key={`${entry.addonId}:${name}`} {...props} />;
    });
}

export const hasSlot = (name: SlotName, addonId: string) => entries.some((entry) => entry.name === name && entry.addonId === addonId);

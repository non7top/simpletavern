import {
  DATABANK_LIMIT_DEFAULTS,
  DATABANK_LIMIT_FIELDS,
  EXPRESSION_LIMIT_DEFAULTS,
  EXPRESSION_LIMIT_FIELDS,
  LOOKUP_LIMIT_DEFAULTS,
  LOOKUP_LIMIT_FIELDS,
  LOREBOOK_LIMIT_DEFAULTS,
  LOREBOOK_LIMIT_FIELDS,
  type LimitField,
  MEMORIES_LIMIT_DEFAULTS,
  MEMORIES_LIMIT_FIELDS,
  OBJECTIVE_LIMIT_DEFAULTS,
  OBJECTIVE_LIMIT_FIELDS,
  RECALL_LIMIT_DEFAULTS,
  RECALL_LIMIT_FIELDS,
  SUMMARY_LIMIT_DEFAULTS,
  SUMMARY_LIMIT_FIELDS,
  TRANSLATE_LIMIT_DEFAULTS,
  TRANSLATE_LIMIT_FIELDS,
  WEBSEARCH_LIMIT_DEFAULTS,
  WEBSEARCH_LIMIT_FIELDS,
} from '../../shared/limits';

export interface AddonLimits {
  addonId: string;
  fields: LimitField[];
  defaults: Record<string, number>;
}

// The numbers each addon lets the user change. A new addon with limits adds one line here.
export const ADDON_LIMITS: AddonLimits[] = [
  { addonId: 'summaries', fields: SUMMARY_LIMIT_FIELDS, defaults: SUMMARY_LIMIT_DEFAULTS },
  { addonId: 'lorebook', fields: LOREBOOK_LIMIT_FIELDS, defaults: LOREBOOK_LIMIT_DEFAULTS },
  { addonId: 'recall', fields: RECALL_LIMIT_FIELDS, defaults: RECALL_LIMIT_DEFAULTS },
  { addonId: 'memories', fields: MEMORIES_LIMIT_FIELDS, defaults: MEMORIES_LIMIT_DEFAULTS },
  { addonId: 'databank', fields: DATABANK_LIMIT_FIELDS, defaults: DATABANK_LIMIT_DEFAULTS },
  { addonId: 'websearch', fields: WEBSEARCH_LIMIT_FIELDS, defaults: WEBSEARCH_LIMIT_DEFAULTS },
  { addonId: 'translate', fields: TRANSLATE_LIMIT_FIELDS, defaults: TRANSLATE_LIMIT_DEFAULTS },
  { addonId: 'objective', fields: OBJECTIVE_LIMIT_FIELDS, defaults: OBJECTIVE_LIMIT_DEFAULTS },
  { addonId: 'expressions', fields: EXPRESSION_LIMIT_FIELDS, defaults: EXPRESSION_LIMIT_DEFAULTS },
  { addonId: 'lookup',fields: LOOKUP_LIMIT_FIELDS, defaults: LOOKUP_LIMIT_DEFAULTS },
];

export const limitsOf = (addonId: string): AddonLimits | undefined => ADDON_LIMITS.find((entry) => entry.addonId === addonId);

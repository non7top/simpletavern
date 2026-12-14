import { INSTRUCT_PRESETS, type InstructTemplate } from '../shared/instruct';

interface Props {
  value: InstructTemplate;
  onChange: (next: InstructTemplate) => void;
}

const FIELDS: { key: Exclude<keyof InstructTemplate, 'stop'>; label: string }[] = [
  { key: 'start', label: 'Start of the prompt' },
  { key: 'systemPrefix', label: 'Before system text' },
  { key: 'systemSuffix', label: 'After system text' },
  { key: 'userPrefix', label: 'Before a user message' },
  { key: 'userSuffix', label: 'After a user message' },
  { key: 'assistantPrefix', label: 'Before a reply' },
  { key: 'assistantSuffix', label: 'After a reply' },
];

export default function InstructEditor({ value, onChange }: Props) {
  return (
    <div className="form">
      <label>
        Template
        <select value="" onChange={(event) => INSTRUCT_PRESETS[event.target.value] && onChange({ ...INSTRUCT_PRESETS[event.target.value], stop: [...INSTRUCT_PRESETS[event.target.value].stop] })}>
          <option value="">Load a template...</option>
          {Object.keys(INSTRUCT_PRESETS).map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        <span className="hint">The templates are written from the usual layout of each format; check the model's page if replies come out wrong. Line breaks in the boxes are part of the text.</span>
      </label>
      <div className="sampler-grid">
        {FIELDS.map((field) => (
          <label key={field.key}>
            {field.label}
            <textarea rows={2} value={value[field.key]} onChange={(event) => onChange({ ...value, [field.key]: event.target.value })} />
          </label>
        ))}
        <label>
          Stop texts (one per line)
          <textarea rows={2} value={value.stop.join('\n')} onChange={(event) => onChange({ ...value, stop: event.target.value.split('\n').filter((line) => line !== '') })} />
        </label>
      </div>
    </div>
  );
}

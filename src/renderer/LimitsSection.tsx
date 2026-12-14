import { type LimitField } from '../shared/limits';

export type LimitValues = Record<string, string>;

interface Props {
  title: string;
  fields: LimitField[];
  values: LimitValues;
  onChange: (key: string, value: string) => void;
}

// Reads the typed values; a field that is empty, not a number or out of range names itself in the error.
export function readLimits(fields: LimitField[], values: LimitValues): Record<string, number> {
  const result: Record<string, number> = {};
  for (const field of fields) {
    const text = (values[field.key] ?? '').trim();
    const value = Number(text);
    if (text === '' || !Number.isFinite(value) || value < field.min || value > field.max) {
      throw new Error(`${field.label}: enter a number from ${field.min} to ${field.max}`);
    }
    result[field.key] = value;
  }
  return result;
}

export function limitValues(fields: LimitField[], defaults: Record<string, number>, saved: Record<string, unknown> | undefined): LimitValues {
  const result: LimitValues = {};
  for (const field of fields) {
    const value = saved?.[field.key];
    result[field.key] = String(typeof value === 'number' && Number.isFinite(value) ? value : defaults[field.key]);
  }
  return result;
}

export default function LimitsSection({ title, fields, values, onChange }: Props) {
  return (
    <>
      <h4>{title}</h4>
      {fields.map((field) => (
        <label key={field.key}>
          {field.label}
          <input type="number" min={field.min} max={field.max} step={field.step} value={values[field.key] ?? ''} onChange={(event) => onChange(field.key, event.target.value)} />
          <span className="hint">{field.hint}</span>
        </label>
      ))}
    </>
  );
}

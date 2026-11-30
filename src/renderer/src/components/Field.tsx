import { cloneElement, isValidElement, useId } from 'react';
import type { ReactElement, ReactNode } from 'react';

/**
 * Label + control + hint/error. If `children` is a single element without an id,
 * an id is injected so the label is associated with the control.
 */
export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: string | null;
  children: ReactNode;
}) {
  const generated = useId();
  let control = children;
  let controlId: string | undefined;
  if (isValidElement(children)) {
    const el = children as ReactElement<{ id?: string; 'aria-describedby'?: string }>;
    controlId = el.props.id ?? generated;
    control = cloneElement(el, {
      id: controlId,
      'aria-describedby': hint || error ? `${controlId}-hint` : undefined,
    });
  }
  return (
    <div className="field">
      {controlId ? <label htmlFor={controlId}>{label}</label> : <span className="field-label">{label}</span>}
      {control}
      {error ? (
        <span className="field-error" id={controlId ? `${controlId}-hint` : undefined}>
          {error}
        </span>
      ) : hint ? (
        <span className="hint" id={controlId ? `${controlId}-hint` : undefined}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (value: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}) {
  return (
    <label className="checkbox">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

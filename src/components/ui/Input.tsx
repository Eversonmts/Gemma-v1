import React from 'react';

interface InputFieldProps extends React.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
  hint?: string;
  leftIcon?: React.ReactNode;
}

export const InputField: React.FC<InputFieldProps> = ({
  label,
  error,
  hint,
  leftIcon,
  className = '',
  id,
  ...props
}) => {
  const inputId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={inputId}
          className="block text-xs font-semibold text-ink mb-1.5"
        >
          {label}
        </label>
      )}
      <div className="relative">
        {leftIcon && (
          <div className="absolute left-3.5 top-1/2 -translate-y-1/2 text-muted pointer-events-none">
            {leftIcon}
          </div>
        )}
        <input
          id={inputId}
          className={`w-full rounded-xl border bg-surface text-ink placeholder:text-muted/80 px-3.5 py-2.5 text-sm outline-none transition-all focus:border-primary focus:ring-3 focus:ring-primary/15 disabled:opacity-60 disabled:bg-surface-2 ${
            leftIcon ? 'pl-10' : ''
          } ${
            error ? 'border-danger focus:border-danger focus:ring-danger/15' : 'border-border'
          } ${className}`}
          {...props}
        />
      </div>
      {error && <p className="mt-1 text-xs font-medium text-danger">{error}</p>}
      {!error && hint && <p className="mt-1 text-[11px] text-muted">{hint}</p>}
    </div>
  );
};

interface SelectFieldProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
}

export const SelectField: React.FC<SelectFieldProps> = ({
  label,
  error,
  children,
  className = '',
  id,
  ...props
}) => {
  const selectId = id || (label ? label.toLowerCase().replace(/\s+/g, '-') : undefined);

  return (
    <div className="w-full">
      {label && (
        <label
          htmlFor={selectId}
          className="block text-xs font-semibold text-ink mb-1.5"
        >
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={`w-full rounded-xl border bg-surface text-ink px-3.5 py-2.5 text-sm outline-none transition-all focus:border-primary focus:ring-3 focus:ring-primary/15 disabled:opacity-60 ${
          error ? 'border-danger' : 'border-border'
        } ${className}`}
        {...props}
      >
        {children}
      </select>
      {error && <p className="mt-1 text-xs font-medium text-danger">{error}</p>}
    </div>
  );
};

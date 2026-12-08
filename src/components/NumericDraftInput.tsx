import { useEffect, useState } from 'react';

interface NumericDraftInputProps {
  id?: string;
  ariaLabel?: string;
  value: number | null;
  onChangeValue: (next: number | null) => void;
  allowNull?: boolean;
  allowNegative?: boolean;
  integerOnly?: boolean;
  min?: number;
  max?: number;
  defaultOnBlur?: number;
  placeholder?: string;
  className?: string;
}

function formatCanonicalNumber(
  value: number | null,
  allowNull: boolean
): string {
  if (value === null || !Number.isFinite(value)) {
    return allowNull ? '' : '0';
  }
  return String(value);
}

export function NumericDraftInput({
  id,
  ariaLabel,
  value,
  onChangeValue,
  allowNull = false,
  allowNegative = false,
  integerOnly = false,
  min,
  max,
  defaultOnBlur = 0,
  placeholder,
  className,
}: NumericDraftInputProps) {
  const [isFocused, setIsFocused] = useState(false);
  const [draft, setDraft] = useState<string>(() => formatCanonicalNumber(value, allowNull));

  useEffect(() => {
    if (!isFocused) {
      setDraft(formatCanonicalNumber(value, allowNull));
    }
  }, [value, allowNull, isFocused]);

  const clampNumeric = (n: number): number => {
    let out = integerOnly ? Math.round(n) : n;
    if (typeof min === 'number') out = Math.max(min, out);
    if (typeof max === 'number') out = Math.min(max, out);
    return out;
  };

  const handleChange = (raw: string) => {
    // Allow direct typing & pasting of numbers, optional decimal point, optional leading '-'
    const sanitized = raw.replace(/,/g, '').trim();

    if (sanitized === '') {
      setDraft('');
      if (allowNull) {
        onChangeValue(null);
      } else {
        onChangeValue(clampNumeric(defaultOnBlur));
      }
      return;
    }

    const pattern = allowNegative
      ? integerOnly
        ? /^-?\d*$/
        : /^-?\d*\.?\d*$/
      : integerOnly
        ? /^\d*$/
        : /^\d*\.?\d*$/;

    if (!pattern.test(sanitized)) {
      return;
    }

    setDraft(sanitized);

    // Intermediate typing states ("-", ".", "-.", "12.") stay in local draft without breaking cursor
    if (
      sanitized === '-' ||
      sanitized === '.' ||
      sanitized === '-.'
    ) {
      return;
    }

    const parsed = integerOnly ? parseInt(sanitized, 10) : parseFloat(sanitized);
    if (!Number.isNaN(parsed) && Number.isFinite(parsed)) {
      onChangeValue(clampNumeric(parsed));
    }
  };

  const handleBlur = () => {
    setIsFocused(false);
    const cleaned = draft.trim();
    if (
      cleaned === '' ||
      cleaned === '-' ||
      cleaned === '.' ||
      cleaned === '-.'
    ) {
      if (allowNull) {
        onChangeValue(null);
        setDraft('');
      } else {
        const fallback = clampNumeric(defaultOnBlur);
        onChangeValue(fallback);
        setDraft(String(fallback));
      }
      return;
    }

    const parsed = integerOnly ? parseInt(cleaned, 10) : parseFloat(cleaned);
    if (Number.isNaN(parsed) || !Number.isFinite(parsed)) {
      if (allowNull) {
        onChangeValue(null);
        setDraft('');
      } else {
        const fallback = clampNumeric(defaultOnBlur);
        onChangeValue(fallback);
        setDraft(String(fallback));
      }
      return;
    }

    const clamped = clampNumeric(parsed);
    onChangeValue(clamped);
    setDraft(String(clamped));
  };

  return (
    <input
      id={id}
      aria-label={ariaLabel}
      type="text"
      inputMode={integerOnly ? 'numeric' : 'decimal'}
      value={draft}
      placeholder={placeholder}
      onFocus={() => {
        setIsFocused(true);
        setDraft(formatCanonicalNumber(value, allowNull));
      }}
      onBlur={handleBlur}
      onChange={(e) => handleChange(e.target.value)}
      className={className}
    />
  );
}

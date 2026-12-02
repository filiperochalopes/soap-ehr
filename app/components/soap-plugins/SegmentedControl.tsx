type Option<T extends string> = {
  disabled?: boolean;
  label: string;
  value: T;
};

export function SegmentedControl<T extends string>(props: {
  onChange: (value: T) => void;
  options: Option<T>[];
  value: T;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded border border-term-line p-1" role="radiogroup">
      {props.options.map((opt) => {
        const selected = props.value === opt.value;
        return (
          <button
            aria-checked={selected}
            className={`h-8 flex-1 whitespace-nowrap rounded px-2 text-sm transition disabled:cursor-not-allowed disabled:opacity-40 ${
              selected ? "bg-term-accent font-medium text-term-accent-ink" : "text-term-muted hover:text-term-ink"
            }`}
            disabled={opt.disabled}
            key={opt.value}
            onClick={() => props.onChange(opt.value)}
            role="radio"
            type="button"
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

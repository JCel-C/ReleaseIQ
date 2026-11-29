export function Logo({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="riq" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#00B7A8" />
          <stop offset="1" stopColor="#0078D4" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill="url(#riq)" />
      <path d="M9 21.5 14 16l3.5 3.5L23 12" fill="none" stroke="#fff" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="23" cy="12" r="2.2" fill="#fff" />
    </svg>
  );
}

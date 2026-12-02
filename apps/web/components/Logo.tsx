export function Logo({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <div className="flex items-center gap-2.5">
      <svg viewBox="0 0 64 64" className={size === 'lg' ? 'h-12 w-12' : 'h-9 w-9'} aria-hidden>
        <rect width="64" height="64" rx="14" fill="#0f1d36" />
        <path d="M14 44c8-2 10-10 18-12s12-10 18-14" stroke="#1ff28a" strokeWidth="5" fill="none" strokeLinecap="round" />
        <circle cx="14" cy="44" r="5" fill="#fff" />
        <circle cx="50" cy="18" r="6" fill="#1ff28a" />
      </svg>
      <div className="leading-tight">
        <div className={`font-extrabold tracking-tight ${size === 'lg' ? 'text-2xl' : 'text-lg'}`}>
          SwiftRoute <span className="text-neon-400">AI</span>
        </div>
        {size === 'lg' && <div className="text-sm text-white/50">Less Driving. More Deliveries.</div>}
      </div>
    </div>
  );
}

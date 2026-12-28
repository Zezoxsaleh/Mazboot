export default function MazbootLogo({ size = 36 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-label="Mazboot logo" role="img">
      <rect width="64" height="64" rx="14" fill="#171512" />
      <path d="M14 40a18 18 0 0 1 36 0z" fill="#f5a623" />
      <rect x="10" y="42" width="44" height="4" rx="2" fill="#f5a623" />
      <circle cx="32" cy="18" r="3.5" fill="#f5a623" />
      <path
        d="M24 33l6 6 11-12"
        fill="none"
        stroke="#171512"
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

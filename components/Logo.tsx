export function Logo() {
  return (
    <div className="flex items-center gap-2">
      <svg
        width="28"
        height="32"
        viewBox="0 0 28 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden
      >
        <path
          d="M14 1.155 26.124 8.155v14L14 29.155 1.876 22.155v-14L14 1.155Z"
          stroke="white"
          strokeWidth="1.5"
        />
        <path
          d="M14 9 20 12.5v7L14 23l-6-3.5v-7L14 9Z"
          fill="white"
          fillOpacity="0.12"
        />
      </svg>
      <span className="font-display text-xl font-semibold tracking-tight text-white">
        Synapse
      </span>
    </div>
  );
}

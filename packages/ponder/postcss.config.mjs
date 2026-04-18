// Ponder uses Vite internally. Vite searches upward for postcss.config.* and
// finds the repo-root one (which requires tailwindcss — a frontend-only dep
// not installed inside this package). Override with an empty plugin list so
// Ponder boot doesn't depend on Tailwind.
//
// The package is ESM (`"type": "module"`), so `.mjs` is the correct extension
// for Vite's PostCSS loader to pick it up without extension coercion quirks.
export default { plugins: [] };

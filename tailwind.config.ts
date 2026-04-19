import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ink: "#000000",
        deep: "#0a0010",
        card: "#0d0d0d",
        muted: "#888888",
      },
      fontFamily: {
        display: ["var(--font-space-grotesk)", "sans-serif"],
        body: ["var(--font-inter)", "sans-serif"],
      },
      backgroundImage: {
        "synapse-gradient":
          "linear-gradient(90deg, #7b2ff7 0%, #f107a3 50%, #ff6b00 100%)",
        "hero-glow":
          "radial-gradient(60% 50% at 10% 30%, rgba(241,7,163,0.35) 0%, rgba(123,47,247,0.15) 35%, rgba(0,0,0,0) 70%)",
      },
      keyframes: {
        float: {
          "0%, 100%": { transform: "translateY(0px)" },
          "50%": { transform: "translateY(-10px)" },
        },
      },
      animation: {
        float: "float 3s ease-in-out infinite",
      },
    },
  },
  plugins: [],
};

export default config;

import type { CSSProperties } from "react";
import { motion } from "framer-motion";

const ease = [0.22, 1, 0.36, 1] as const;

const headlineStyle: CSSProperties = {
  fontSize: "clamp(48px, 6.2vw, 84px)",
  fontWeight: 700,
  color: "#ffffff",
  lineHeight: 1.05,
  letterSpacing: "-0.025em",
  margin: 0,
};

const bodyStyle: CSSProperties = {
  marginTop: 22,
  fontSize: 16,
  color: "rgba(255,255,255,0.65)",
  lineHeight: 1.6,
  maxWidth: 480,
  fontWeight: 400,
};

const ctaRowStyle: CSSProperties = {
  display: "flex",
  gap: 12,
  marginTop: 32,
};

const primaryButtonStyle: CSSProperties = {
  background: "rgba(255,255,255,0.95)",
  backdropFilter: "blur(8px)",
  WebkitBackdropFilter: "blur(8px)",
  border: "1px solid rgba(255,255,255,0.4)",
  color: "#0a0a12",
  padding: "12px 22px",
  borderRadius: 100,
  fontWeight: 600,
  fontSize: 14,
  cursor: "pointer",
  transition: "transform 0.2s ease, background 0.2s ease",
};

const secondaryButtonStyle: CSSProperties = {
  background: "rgba(255,255,255,0.08)",
  backdropFilter: "blur(12px)",
  WebkitBackdropFilter: "blur(12px)",
  border: "1px solid rgba(255,255,255,0.15)",
  color: "white",
  padding: "12px 22px",
  borderRadius: 100,
  fontWeight: 500,
  fontSize: 14,
  cursor: "pointer",
  transition: "background 0.2s ease",
};

export default function HeroText() {
  return (
    <div>
      <motion.h1
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease, delay: 0 }}
        style={headlineStyle}
      >
        Cross-border
        <br />
        finance
      </motion.h1>

      <motion.p
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease, delay: 0.12 }}
        style={bodyStyle}
      >
        Accept payments, manage and custody your assets with ease, enjoy
        seamless on/off-ramping between cryptocurrencies and fiat, and explore
        integrated eCommerce solutions.
      </motion.p>

      <motion.div
        initial={{ opacity: 0, y: 30 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.8, ease, delay: 0.24 }}
        style={ctaRowStyle}
      >
        <button
          style={primaryButtonStyle}
          onMouseEnter={(e) => (e.currentTarget.style.background = "#ffffff")}
          onMouseLeave={(e) =>
            (e.currentTarget.style.background = "rgba(255,255,255,0.95)")
          }
        >
          Get Started →
        </button>
        <button
          style={secondaryButtonStyle}
          onMouseEnter={(e) =>
            (e.currentTarget.style.background = "rgba(255,255,255,0.15)")
          }
          onMouseLeave={(e) =>
            (e.currentTarget.style.background = "rgba(255,255,255,0.08)")
          }
        >
          Contact Sales →
        </button>
      </motion.div>
    </div>
  );
}

import type { CSSProperties } from "react";

const links = [
  "Products",
  "Pricing",
  "Developers",
  "Resources",
  "Contact Sales",
];

const navStyle: CSSProperties = {
  position: "fixed",
  top: 0,
  left: 0,
  right: 0,
  padding: "24px 40px",
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  background: "transparent",
  zIndex: 100,
};

const logoStyle: CSSProperties = {
  color: "white",
  fontWeight: 700,
  fontSize: 18,
  letterSpacing: "-0.01em",
};

const linksWrapStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 32,
  position: "absolute",
  left: "50%",
  transform: "translateX(-50%)",
};

const linkStyle: CSSProperties = {
  color: "rgba(255,255,255,0.75)",
  fontSize: 14,
  transition: "color 0.2s ease",
};

const ctaWrapStyle: CSSProperties = {
  display: "flex",
  alignItems: "center",
  gap: 8,
};

const loginStyle: CSSProperties = {
  background: "rgba(255,255,255,0.08)",
  border: "1px solid rgba(255,255,255,0.1)",
  color: "white",
  fontSize: 13,
  padding: "9px 18px",
  borderRadius: 100,
  cursor: "pointer",
  fontWeight: 500,
  backdropFilter: "blur(10px)",
  WebkitBackdropFilter: "blur(10px)",
};

const startedStyle: CSSProperties = {
  background: "#ffffff",
  border: "none",
  color: "#0a0a12",
  fontSize: 13,
  padding: "9px 18px",
  borderRadius: 100,
  cursor: "pointer",
  fontWeight: 600,
};

export default function Navbar() {
  return (
    <nav style={navStyle}>
      <div style={logoStyle}>Sellix</div>
      <div style={linksWrapStyle}>
        {links.map((l) => (
          <a
            key={l}
            href="#"
            style={linkStyle}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#ffffff")}
            onMouseLeave={(e) =>
              (e.currentTarget.style.color = "rgba(255,255,255,0.75)")
            }
          >
            {l}
          </a>
        ))}
      </div>
      <div style={ctaWrapStyle}>
        <button style={loginStyle}>Login</button>
        <button style={startedStyle}>Get Started →</button>
      </div>
    </nav>
  );
}

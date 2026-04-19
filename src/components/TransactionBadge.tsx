import type { CSSProperties } from "react";
import { motion } from "framer-motion";

const wrapStyle: CSSProperties = {
  position: "absolute",
  right: "6vw",
  top: "50%",
  transform: "translateY(60%)",
  background: "rgba(20,18,30,0.85)",
  backdropFilter: "blur(20px)",
  WebkitBackdropFilter: "blur(20px)",
  border: "1px solid rgba(255,255,255,0.1)",
  borderRadius: 16,
  padding: "12px 16px",
  minWidth: 180,
  boxShadow: "0 8px 32px rgba(0,0,0,0.4)",
  display: "flex",
  alignItems: "center",
  gap: 12,
  pointerEvents: "auto",
};

const iconStyle: CSSProperties = {
  width: 36,
  height: 36,
  borderRadius: 999,
  background: "radial-gradient(circle at 30% 30%, #3d2a8c 0%, #1f1545 80%)",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "#f7931a",
  fontWeight: 700,
  fontSize: 18,
  flexShrink: 0,
  border: "1px solid rgba(255,255,255,0.08)",
};

const topTextStyle: CSSProperties = {
  color: "white",
  fontSize: 13,
  fontWeight: 500,
  lineHeight: 1.3,
};

const bottomTextStyle: CSSProperties = {
  color: "rgba(255,255,255,0.5)",
  fontSize: 12,
  marginTop: 2,
};

export default function TransactionBadge() {
  return (
    <motion.div
      initial={{ opacity: 0, x: 40, scale: 0.9 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      transition={{ delay: 1.2, duration: 0.6, ease: "easeOut" }}
      style={wrapStyle}
    >
      <div style={iconStyle}>₿</div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={topTextStyle}>0.1 BTC sent to Janet</div>
        <div style={bottomTextStyle}>$6,019.26</div>
      </div>
    </motion.div>
  );
}

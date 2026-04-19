import Navbar from "./components/Navbar";
import HeroText from "./components/HeroText";
import TransactionBadge from "./components/TransactionBadge";
import GlobeScene from "./components/GlobeScene";

export default function App() {
  return (
    <div
      style={{
        position: "relative",
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        background:
          "radial-gradient(ellipse at center, #0a0a12 0%, #000008 60%, #000000 100%)",
      }}
    >
      <div style={{ position: "absolute", inset: 0, zIndex: 0 }}>
        <GlobeScene />
      </div>

      <div style={{ position: "relative", zIndex: 20 }}>
        <Navbar />
      </div>

      <div
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 10,
          display: "flex",
          alignItems: "center",
          pointerEvents: "none",
        }}
      >
        <div
          style={{
            paddingLeft: "7vw",
            paddingTop: "2vh",
            maxWidth: "640px",
            pointerEvents: "auto",
          }}
        >
          <HeroText />
        </div>
        <TransactionBadge />
      </div>
    </div>
  );
}

import { Navbar } from "@/components/Navbar";
import { HeroSection } from "@/components/HeroSection";
import { GlobeSectionClient } from "@/components/GlobeSectionClient";
import { StatsMarquee } from "@/components/StatsMarquee";
import { AdvantagesSection } from "@/components/AdvantagesSection";
import { IntegrationsSection } from "@/components/IntegrationsSection";
import { DevelopmentSection } from "@/components/DevelopmentSection";
import { SecuritySection } from "@/components/SecuritySection";
import { SolutionsCarousel } from "@/components/SolutionsCarousel";
import { FinalCtaSection } from "@/components/FinalCtaSection";
import { Footer } from "@/components/Footer";

export default function Page() {
  return (
    <main className="relative min-h-screen overflow-x-hidden">
      <Navbar />
      <HeroSection />
      <GlobeSectionClient />
      <StatsMarquee />
      <AdvantagesSection />
      <IntegrationsSection />
      <DevelopmentSection />
      <SecuritySection />
      <SolutionsCarousel />
      <FinalCtaSection />
      <Footer />
    </main>
  );
}

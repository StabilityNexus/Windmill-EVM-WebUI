import HeroSection from '@/components/landing/HeroSection';
import InteractiveCurveSimulator from '@/components/simulator/InteractiveCurveSimulator';
import FeaturesSection from '@/components/landing/FeaturesSection';
import HowItWorksSection from '@/components/landing/HowItWorksSection';
import CTASection from '@/components/landing/CTASection';
import WalletModal from '@/components/wallet/WalletModal';

export default function Home() {
  return (
    <main className="w-full min-h-screen bg-background text-foreground transition-colors duration-300">
      <WalletModal />
      {/* Hero Section with Live Curve Preview */}
      <HeroSection />

      {/* Interactive Mathematical Curve Simulator */}
      <section className="w-full max-w-5xl mx-auto px-4 sm:px-6 my-16">
        <InteractiveCurveSimulator />
      </section>

      {/* Protocol Features Section */}
      <FeaturesSection />

      {/* Order Matching Lifecycle Section */}
      <HowItWorksSection />

      {/* Platform & Keeper CTAs */}
      <CTASection />
    </main>
  );
}

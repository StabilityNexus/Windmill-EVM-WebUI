import Link from 'next/link';
import HeroSection from '@/components/landing/HeroSection';
import InteractiveCurveSimulator from '@/components/simulator/InteractiveCurveSimulator';
import FeaturesSection from '@/components/landing/FeaturesSection';
import HowItWorksSection from '@/components/landing/HowItWorksSection';
import CTASection from '@/components/landing/CTASection';
import WalletModal from '@/components/wallet/WalletModal';
import Reveal from '@/components/reveal';

const PROTOCOL_ADVANTAGES = [
  {
    label: 'No Front-Running',
    direction: 'fade-up',
    copy: 'Price slopes converge naturally over time and settle atomically on-chain, reducing MEV and sandwich attacks.',
  },
  {
    label: 'Minimal Storage Footprint',
    direction: 'fade-down',
    copy: 'Order prices are computed on the fly from P(t) = P₀ + s · t instead of storing large static orderbooks.',
  },
  {
    label: 'Open Keeper Economy',
    direction: 'fade-left',
    copy: 'Anyone can run a keeper bot to sweep compatible orders and earn a flat 0.1% fee per matched trade.',
  },
  {
    label: 'Multi-Chain Ready',
    direction: 'fade-right',
    copy: 'The same deterministic matching engine runs seamlessly across supported EVM networks.',
  },
] as const;

const QUICK_LINKS = [
  {
    title: 'Launch Dashboard',
    description: 'Create slope-based orders and monitor live positions.',
    href: '/dashboard',
  },
  {
    title: 'Run a Keeper',
    description: 'Explore keeper mechanics and start matching orders.',
    href: '/keepers',
  },
  {
    title: 'Read the Docs',
    description: 'Review contract architecture, formulas, and guides.',
    href: '/docs',
  },
] as const;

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

      {/* Why Dynamic Matchmaking Section (with Scroll Reveal) */}
      <section
        id="why-dynamic-matchmaking"
        className="bg-neutral-50 dark:bg-[#0a0a0a] text-foreground section-padding border-t border-black/5 dark:border-white/10 transition-colors duration-300"
      >
        <div className="mx-auto max-w-4xl px-6 md:px-8">
          <Reveal direction="fade-up">
            <div className="text-center max-w-2xl mx-auto mb-16 flex flex-col items-center">
              <h2 className="text-xs font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500 mb-3">
                Built for Efficiency
              </h2>
              <p className="text-2xl sm:text-3xl font-extrabold text-black dark:text-white tracking-tight leading-tight">
                Why Dynamic Matchmaking?
              </p>
              <p className="mt-4 text-sm sm:text-base text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Windmill replaces static limit orders with time-varying price curves, giving traders
                fairer execution and keepers transparent incentives.
              </p>
            </div>
          </Reveal>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
            {PROTOCOL_ADVANTAGES.map((item) => (
              <Reveal key={item.label} direction={item.direction}>
                <div className="feature-card-white h-full">
                  <p className="text-xs font-bold uppercase tracking-wider text-neutral-400 dark:text-neutral-500 mb-2">
                    {item.label}
                  </p>
                  <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    {item.copy}
                  </p>
                </div>
              </Reveal>
            ))}
          </div>

          <Reveal
            direction="fade-up"
            stagger={0.12}
            className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-6"
          >
            {QUICK_LINKS.map((link) => (
              <Link
                key={link.href}
                href={link.href}
                className="feature-card-white h-full block transition-transform duration-200 hover:-translate-y-0.5"
              >
                <p className="text-sm font-semibold text-black dark:text-white mb-1">
                  {link.title} →
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  {link.description}
                </p>
              </Link>
            ))}
          </Reveal>
        </div>
      </section>

      {/* Platform & Keeper CTAs */}
      <CTASection />
    </main>
  );
}

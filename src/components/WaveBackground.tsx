import { useId } from 'react';

interface WaveBackgroundProps {
  variant?: 'auth' | 'gate' | 'app';
}

export function WaveBackground({ variant = 'app' }: WaveBackgroundProps) {
  const uid = useId().replace(/:/g, '');
  const topGrad1 = `wave-top-1-${uid}`;
  const topGrad2 = `wave-top-2-${uid}`;
  const botGrad1 = `wave-bot-1-${uid}`;
  const botGrad2 = `wave-bot-2-${uid}`;
  const botGrad3 = `wave-bot-3-${uid}`;

  const isShowcase = variant === 'auth' || variant === 'gate';

  return (
    <div
      aria-hidden="true"
      className="no-print fixed inset-0 z-0 pointer-events-none overflow-hidden select-none"
    >
      {/* Subtle atmospheric base radial illumination */}
      <div
        className={`wave-ambient-glow absolute -top-36 left-1/4 w-[760px] h-[440px] rounded-full blur-3xl transition-opacity duration-500 ${
          isShowcase
            ? 'bg-sky-400/20 dark:bg-blue-600/18 opacity-90'
            : 'bg-sky-400/14 dark:bg-blue-600/12 opacity-75'
        }`}
      />
      <div
        className={`wave-ambient-glow-alt absolute -bottom-40 right-1/6 w-[680px] h-[400px] rounded-full blur-3xl transition-opacity duration-500 ${
          isShowcase
            ? 'bg-cyan-400/18 dark:bg-teal-500/14 opacity-85'
            : 'bg-cyan-400/12 dark:bg-cyan-500/10 opacity-70'
        }`}
      />

      {/* Top Horizon Layered Wave Ribbons */}
      <div
        className={`absolute top-0 left-0 right-0 overflow-hidden ${
          isShowcase ? 'h-[360px] sm:h-[440px]' : 'h-[260px] sm:h-[320px]'
        }`}
      >
        {/* Wave Layer A - Slow Back Fill */}
        <div className="wave-layer-slow absolute top-0 left-0 w-[200%] h-full">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient id={topGrad1} x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#2563EB" stopOpacity="0.16" />
                <stop offset="50%" stopColor="#0EA5E9" stopOpacity="0.12" />
                <stop offset="100%" stopColor="#14B8A6" stopOpacity="0.08" />
              </linearGradient>
            </defs>
            <path
              fill={`url(#${topGrad1})`}
              d="M0,0 L2880,0 L2880,140 C2640,210 2400,70 2160,140 C1920,210 1680,70 1440,140 C1200,210 960,70 720,140 C480,210 240,70 0,140 Z"
            />
          </svg>
        </div>

        {/* Wave Layer B - Reverse Secondary Ribbon */}
        <div className="wave-layer-reverse absolute top-0 left-0 w-[200%] h-full">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient id={topGrad2} x1="100%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.12" />
                <stop offset="55%" stopColor="#3B82F6" stopOpacity="0.09" />
                <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.04" />
              </linearGradient>
            </defs>
            <path
              fill={`url(#${topGrad2})`}
              d="M0,0 L2880,0 L2880,104 C2640,178 2400,44 2160,104 C1920,178 1680,44 1440,104 C1200,178 960,44 720,104 C480,178 240,44 0,104 Z"
            />
            <path
              fill="none"
              stroke="#38BDF8"
              strokeOpacity="0.22"
              strokeWidth="1.5"
              d="M0,104 C240,44 480,178 720,104 C960,44 1200,178 1440,104 C1680,44 1920,178 2160,104 C2400,44 2640,178 2880,104"
            />
          </svg>
        </div>
      </div>

      {/* Bottom Horizon Flowing Sea Waves */}
      <div
        className={`absolute bottom-0 left-0 right-0 overflow-hidden ${
          isShowcase ? 'h-[280px] sm:h-[360px]' : 'h-[220px] sm:h-[280px]'
        }`}
      >
        {/* Back Horizon Crest */}
        <div className="wave-layer-slow absolute bottom-0 left-0 w-[200%] h-full">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient id={botGrad1} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#1D4ED8" stopOpacity="0.11" />
                <stop offset="50%" stopColor="#0284C7" stopOpacity="0.15" />
                <stop offset="100%" stopColor="#0D9488" stopOpacity="0.10" />
              </linearGradient>
            </defs>
            <path
              fill={`url(#${botGrad1})`}
              d="M0,165 C240,95 480,225 720,165 C960,95 1200,225 1440,165 C1680,95 1920,225 2160,165 C2400,95 2640,225 2880,165 L2880,320 L0,320 Z"
            />
          </svg>
        </div>

        {/* Mid Horizon Counter-Flow Wave */}
        <div className="wave-layer-reverse absolute bottom-0 left-0 w-[200%] h-full">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient id={botGrad2} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#0EA5E9" stopOpacity="0.13" />
                <stop offset="50%" stopColor="#2563EB" stopOpacity="0.10" />
                <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.13" />
              </linearGradient>
            </defs>
            <path
              fill={`url(#${botGrad2})`}
              d="M0,205 C240,255 480,145 720,205 C960,255 1200,145 1440,205 C1680,255 1920,145 2160,205 C2400,255 2640,145 2880,205 L2880,320 L0,320 Z"
            />
            <path
              fill="none"
              stroke="#0EA5E9"
              strokeOpacity="0.24"
              strokeWidth="1.5"
              d="M0,205 C240,255 480,145 720,205 C960,255 1200,145 1440,205 C1680,255 1920,145 2160,205 C2400,255 2640,145 2880,205"
            />
          </svg>
        </div>

        {/* Front Crisp Crest Wave */}
        <div className="wave-layer-fast absolute bottom-0 left-0 w-[200%] h-full">
          <svg
            viewBox="0 0 2880 320"
            preserveAspectRatio="none"
            className="w-full h-full"
          >
            <defs>
              <linearGradient id={botGrad3} x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#3B82F6" stopOpacity="0.09" />
                <stop offset="50%" stopColor="#14B8A6" stopOpacity="0.11" />
                <stop offset="100%" stopColor="#2563EB" stopOpacity="0.09" />
              </linearGradient>
            </defs>
            <path
              fill={`url(#${botGrad3})`}
              d="M0,248 C360,200 360,295 720,248 C1080,200 1080,295 1440,248 C1800,200 1800,295 2160,248 C2520,200 2520,295 2880,248 L2880,320 L0,320 Z"
            />
            <path
              fill="none"
              stroke="#60A5FA"
              strokeOpacity="0.22"
              strokeWidth="1.25"
              d="M0,248 C360,200 360,295 720,248 C1080,200 1080,295 1440,248 C1800,200 1800,295 2160,248 C2520,200 2520,295 2880,248"
            />
          </svg>
        </div>
      </div>
    </div>
  );
}

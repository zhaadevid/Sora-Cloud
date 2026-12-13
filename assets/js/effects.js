(() => {
  'use strict';

  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const loadScript = (src) =>
    new Promise((resolve, reject) => {
      const existing = Array.from(document.scripts).find((script) => script.src.endsWith(src));
      if (existing) {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => reject(new Error(`Gagal memuat ${src}`));
      document.head.appendChild(script);
    });

  const onIdle = (callback) => {
    if ('requestIdleCallback' in window) window.requestIdleCallback(callback, { timeout: 2000 });
    else window.setTimeout(callback, 200);
  };

  const hasWebGL = () => {
    try {
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('webgl') || canvas.getContext('experimental-webgl');
      if (!context) return false;
      context.getExtension('WEBGL_lose_context')?.loseContext();
      return true;
    } catch {
      return false;
    }
  };

  const initVanta = () => {
    const target = document.getElementById('vanta-clouds');
    if (!target || reducedMotion || !window.VANTA || !window.THREE) return;

    try {
      window.VANTA.CLOUDS({
        el: target,
        mouseControls: false,
        touchControls: false,
        gyroControls: false,
        minHeight: 240,
        minWidth: 240,
        scale: 1,
        scaleMobile: 1,
        speed: 0.4,
        backgroundColor: 0xf6f0e5,
        skyColor: 0xfbf7ef,
        cloudColor: 0xe8cdbd,
        cloudShadowColor: 0xc79a86,
        sunColor: 0xb85c3e,
        sunGlowColor: 0xd9a38e
      });
    } catch (error) {
      console.warn('[Clint XD] Efek Vanta tidak dapat dimuat.', error);
    }
  };

  const initLottie = () => {
    const container = document.getElementById('hero-lottie');
    if (!container || !window.lottie) return;

    const animation = window.lottie.loadAnimation({
      container,
      renderer: 'svg',
      loop: true,
      autoplay: !reducedMotion,
      path: 'assets/lottie/chrome-pulse.json'
    });

    if (reducedMotion) {
      animation.addEventListener('DOMLoaded', () => animation.goToAndStop(20, true));
    }
  };

  onIdle(() => {
    const vantaTask =
      !reducedMotion && hasWebGL()
        ? (async () => {
            await loadScript('assets/vendor/three.min.js');
            await loadScript('assets/vendor/vanta.clouds.min.js');
            initVanta();
          })().catch((error) => console.warn('[Clint XD] Vanta dilewati.', error))
        : Promise.resolve();

    const lottieTask = loadScript('assets/vendor/lottie.min.js')
      .then(initLottie)
      .catch((error) => console.warn('[Clint XD] Lottie dilewati.', error));

    Promise.allSettled([vantaTask, lottieTask]);
  });
})();

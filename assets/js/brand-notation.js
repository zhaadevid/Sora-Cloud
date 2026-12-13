(() => {
  'use strict';

  const applyBrandNotation = () => {
    const annotate = window.RoughNotation?.annotate;
    if (typeof annotate !== 'function') return;

    const targets = document.querySelectorAll('.brand-word');
    if (!targets.length) return;

    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    targets.forEach((element, index) => {
      if (element.dataset.roughAnnotated === '1') return;
      element.dataset.roughAnnotated = '1';

      const isFooter = Boolean(element.closest('.site-footer'));
      const annotation = annotate(element, {
        type: 'underline',
        color: isFooter ? '#3b82f6' : '#2563eb',
        strokeWidth: 2,
        padding: [0, 2, 2, 2],
        iterations: 2,
        animate: !reducedMotion,
        animationDuration: 850
      });

      window.setTimeout(() => annotation.show(), index * 180);
    });
  };

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(applyBrandNotation).catch(applyBrandNotation);
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', applyBrandNotation, { once: true });
  } else {
    applyBrandNotation();
  }
})();

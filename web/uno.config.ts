import { defineConfig, presetAttributify, presetIcons, presetUno } from 'unocss'

const FONT_WEIGHTS = { light: 300, normal: 400, medium: 500, semibold: 600, bold: 700, extrabold: 800, black: 900 }

export default defineConfig({
  theme: {
    fontFamily: {
      sans: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      serif: 'Georgia, "Times New Roman", serif',
      mono: '"Cascadia Mono", "SFMono-Regular", Consolas, monospace',
      display: '"Microsoft YaHei", "PingFang SC", ui-sans-serif, system-ui, sans-serif',
    },
    // 令牌映射：组件写 bg-surface1 / text-ink / border-line，明暗由 style.css 派生。
    colors: {
      surface1: 'var(--surface-1)',
      surface2: 'var(--surface-2)',
      surface3: 'var(--surface-3)',
      'surface-inset': 'var(--surface-inset)',
      line: 'var(--surface-border)',
      'line-strong': 'var(--surface-border-strong)',
      ink: 'var(--text-1)',
      'ink-2': 'var(--text-2)',
      'ink-3': 'var(--text-3)',
      'data-gold': 'var(--data-gold)',
      'data-coupon': 'var(--data-coupon)',
      'data-diamond': 'var(--data-diamond)',
      'data-bean': 'var(--data-bean)',
      'data-exp': 'var(--data-exp)',
      'success': 'var(--success)',
      'success-soft': 'var(--success-soft)',
      'success-border': 'var(--success-border)',
      'success-hover': 'var(--success-hover)',
      'warning': 'var(--warning)',
      'warning-soft': 'var(--warning-soft)',
      'warning-border': 'var(--warning-border)',
      'warning-hover': 'var(--warning-hover)',
      'danger': 'var(--danger)',
      'danger-soft': 'var(--danger-soft)',
      'danger-border': 'var(--danger-border)',
      'danger-hover': 'var(--danger-hover)',
      'info': 'var(--info)',
      'info-soft': 'var(--info-soft)',
      'info-border': 'var(--info-border)',
      'info-hover': 'var(--info-hover)',
      'accent': 'var(--accent)',
      'accent-soft': 'var(--accent-soft)',
      'accent-border': 'var(--accent-border)',
      'accent-hover': 'var(--accent-hover)',
    },
    boxShadow: {
      1: 'var(--shadow-1)',
      2: 'var(--shadow-2)',
      3: 'var(--shadow-3)',
    },
  },
  // 字重类走 style.css 的 --fw-* 令牌，深色主题统一减 40。
  rules: [
    [/^font-(light|normal|medium|semibold|bold|extrabold|black)$/, ([, name]) => ({
      'font-weight': `var(--fw-${FONT_WEIGHTS[name as keyof typeof FONT_WEIGHTS]})`,
    })],
  ],
  shortcuts: {
    'cartoon-card': 'rounded-[var(--r-lg)] border border-line bg-surface1 shadow-1 transition-colors',
    'farm-gradient': 'bg-[var(--ui-primary)]',
    'farm-gradient-warm': 'bg-[var(--ui-warning)]',
    'soil-bg': 'bg-gradient-to-b from-[#8b6914] to-[#6b4f0e]',
    'grass-bg': 'bg-gradient-to-b from-[#6dbf5b] to-[#4a8c3f]',
    'sky-bg': 'bg-gradient-to-b from-[#b8e4f7] to-[#87ceeb]',
    'farm-card': 'cartoon-card p-4',
    'farm-panel': 'cartoon-card p-5',
    'farm-input': 'rounded-md border px-3 py-2 outline-none transition-colors focus:border-[var(--theme-primary)] focus:ring-2 focus:ring-[var(--theme-primary)]/20',
    'farm-badge': 'inline-flex items-center rounded-full border border-line px-2.5 py-1 text-xs font-medium',
    'farm-title': 'font-display text-xl text-ink',
    'farm-text': 'font-body text-ink-2',
    'wood-frame': 'rounded-lg border-2 border-[#8b6914] shadow-sm',
    'grass-land': 'rounded-lg border-2 border-[#3a6b2e] bg-[#4a8c3f]',
    'soil-land': 'rounded-lg border-2 border-[#6b4f0e] bg-[#8b6914]',
  },
  content: {
    pipeline: {
      include: [
        /\.(vue|svelte|[jt]sx|mdx?|astro|elm|php|phtml|html)($|\?)/,
        'src/**/*.{js,ts}',
      ],
    },
  },
  presets: [
    presetUno(),
    // Attribute utilities use un-* so Vue expressions are not parsed as icon names.
    presetAttributify({ prefixedOnly: true }),
    presetIcons({
      scale: 1.2,
      warn: true,
      // 行内图标与文字视觉中心对齐；在 flex 容器里该属性不生效，不影响已有布局。
      extraProperties: { 'vertical-align': '-0.125em' },
      collections: {
        'carbon': () => import('@iconify-json/carbon/icons.json').then(i => i.default),
        'fas': () => import('@iconify-json/fa-solid/icons.json').then(i => i.default),
        'svg-spinners': () => import('@iconify-json/svg-spinners/icons.json').then(i => i.default),
      },
    }),
  ],
})

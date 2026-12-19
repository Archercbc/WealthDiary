/**
 * 品牌標誌（無字版）：成長長條＋一支箭射穿被咬一口的餅乾。
 * 箭＝Archer，餅乾＝綽號，往右上＝資產成長。完整版（含 archer 字樣）在 public/icon.svg。
 * 內容只有 ASCII，btoa 在 Node 與 Edge runtime 都能用。
 */
const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#11857b"/><stop offset="1" stop-color="#0b5550"/></linearGradient>
    <mask id="bite"><rect width="512" height="512" fill="#fff"/><circle cx="352" cy="120" r="38" fill="#000"/><circle cx="384" cy="150" r="26" fill="#000"/><circle cx="322" cy="90" r="24" fill="#000"/></mask>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <g transform="translate(256 256) scale(1.04) translate(-268 -236)">
    <g fill="#fffaf0" opacity="0.3">
      <rect x="64" y="322" width="68" height="76" rx="12"/>
      <rect x="148" y="273" width="68" height="125" rx="12"/>
      <rect x="232" y="223" width="68" height="175" rx="12"/>
    </g>
    <path d="M68 318 L440 99" stroke="#fffaf0" stroke-width="16" stroke-linecap="round"/>
    <g stroke="#fffaf0" stroke-width="11" stroke-linecap="round">
      <path d="M100 299 l-7 27 M100 299 l-27 -7"/>
      <path d="M84 308 l-7 27 M84 308 l-27 -7"/>
    </g>
    <g transform="translate(364 170) scale(0.806) translate(-268 -206)">
    <g mask="url(#bite)">
      <circle cx="268" cy="206" r="134" fill="#b7791f"/>
      <circle cx="268" cy="199" r="127" fill="#e2ab4c"/>
      <g fill="#5a3518" transform="translate(268 202) scale(0.92) translate(-256 -214)">
        <path d="M180 150 q14 -12 30 -2 q8 14 -4 26 q-18 6 -28 -6 q-6 -10 2 -18 Z"/>
        <path d="M284 186 q16 -6 26 6 q4 16 -10 22 q-16 2 -20 -10 q-2 -12 4 -18 Z"/>
        <path d="M176 254 q12 -10 26 -2 q6 14 -6 22 q-14 4 -22 -6 q-4 -8 2 -14 Z"/>
        <path d="M250 292 q16 -8 28 4 q4 14 -10 22 q-16 4 -22 -8 q-2 -10 4 -18 Z"/>
        <path d="M322 262 q12 -6 20 4 q2 12 -8 16 q-12 2 -15 -8 q-1 -8 3 -12 Z"/>
        <path d="M228 122 q10 -6 18 2 q2 10 -6 14 q-10 2 -13 -6 q-1 -6 1 -10 Z"/>
      </g>
    </g>
    </g>
    <path d="M474 79 L446 126 L419 81 Z" fill="#fffaf0" stroke="#fffaf0" stroke-width="8" stroke-linejoin="round"/>
  </g>
</svg>`;

export const BRAND_MARK_SRC = `data:image/svg+xml;base64,${btoa(MARK)}`;

// bg: terminal, panel: yan panel, bar: başlık, line: çizgi, fg/dim: yazı, acc: vurgu, on: vurgu üstü yazı
const DARK = { red: '#f2777a', green: '#8fcf87', yellow: '#ecc370', blue: '#6cb2f0', magenta: '#cf9be6', cyan: '#62cfcf' };
const LIGHT = { red: '#b3282d', green: '#2f7a35', yellow: '#8a6100', blue: '#1f5fae', magenta: '#85399e', cyan: '#0f7079' };
window.THEMES = {
  cini:   { name: 'Çini',   bg: '#0f1c2b', panel: '#132437', bar: '#0b1622', line: '#22384f', fg: '#d9e5ee', dim: '#8ba3b7', acc: '#35c4b5', on: '#06211f', ansi: DARK },
  kor:    { name: 'Kor',    bg: '#1d1917', panel: '#26201d', bar: '#161311', line: '#3b322d', fg: '#eae0d8', dim: '#a89a8f', acc: '#f08a4b', on: '#2a1204', ansi: DARK },
  orman:  { name: 'Orman',  bg: '#14201a', panel: '#1a2a22', bar: '#0f1914', line: '#2b4035', fg: '#dce8df', dim: '#8fa899', acc: '#a5cf5e', on: '#172405', ansi: DARK },
  murdum: { name: 'Mürdüm', bg: '#211a2e', panel: '#2a213a', bar: '#191323', line: '#413455', fg: '#e8e0f2', dim: '#a497b8', acc: '#e58fb4', on: '#330f20', ansi: DARK },
  gece:   { name: 'Gece',   bg: '#000000', panel: '#0c0c0d', bar: '#000000', line: '#28282b', fg: '#e6e6e6', dim: '#949499', acc: '#6ea8fe', on: '#04142e', ansi: DARK },
  sis:    { name: 'Sis',    bg: '#f7f9fb', panel: '#eaeff3', bar: '#dfe6ec', line: '#c9d4dd', fg: '#1c2a36', dim: '#566876', acc: '#0b6fa8', on: '#ffffff', ansi: LIGHT, light: true },
};
window.termTheme = (t) => ({
  background: t.bg, foreground: t.fg, cursor: t.acc, cursorAccent: t.bg,
  selectionBackground: t.acc + '55',
  black: t.light ? t.fg : '#2b3440', white: t.light ? '#6b7884' : '#d5dbe1',
  brightBlack: t.dim, brightWhite: t.light ? t.fg : '#ffffff',
  ...t.ansi,
  ...Object.fromEntries(Object.entries(t.ansi).map(([k, v]) => ['bright' + k[0].toUpperCase() + k.slice(1), v])),
});

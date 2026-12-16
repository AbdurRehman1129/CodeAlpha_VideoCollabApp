import { useState } from 'react';

export default function ThemeToggle({ className = '' }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.theme || 'dark');
  const next = theme === 'dark' ? 'light' : 'dark';

  function toggle() {
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem('vc-theme', next); } catch { /* storage blocked */ }
    setTheme(next);
  }

  return (
    <button type="button" className={`theme-toggle ${className}`} onClick={toggle}
      aria-label={`Switch to ${next} theme`} title={`Switch to ${next} theme`}>
      {theme === 'dark' ? '☀️' : '🌙'}
    </button>
  );
}

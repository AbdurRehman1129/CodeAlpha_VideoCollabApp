import { useCallback, useState } from 'react';

// Like useState, but the value is remembered in localStorage (survives refresh / reopening).
export default function usePersistentState(key, initialValue) {
  const [value, setValue] = useState(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? initialValue : JSON.parse(raw);
    } catch {
      return initialValue;
    }
  });

  const set = useCallback(
    (next) => {
      setValue((prev) => {
        const v = typeof next === 'function' ? next(prev) : next;
        try {
          localStorage.setItem(key, JSON.stringify(v));
        } catch {
          /* storage not available, keep going without saving */
        }
        return v;
      });
    },
    [key]
  );

  return [value, set];
}

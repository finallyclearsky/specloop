import type { Embedded, Info, Side } from './types';

async function json<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

export function embedded(): Embedded | null {
  const holder = document.getElementById('spec-data');
  try {
    return holder ? JSON.parse(holder.textContent || '') : null;
  } catch {
    return null;
  }
}

export function getInfo() {
  return json<Info>('api/info');
}

export function getSpec() {
  return json<Side>('api/spec');
}

export async function putSpec(text: string, version: string) {
  const response = await fetch('api/spec', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, version }) });
  if (response.status === 409) return false;
  if (!response.ok) throw new Error(`save: ${response.status}`);
  return true;
}

export function watch(onChange: () => void, onLive: (live: boolean) => void) {
  const source = new EventSource('api/events');
  source.onmessage = onChange;
  source.onopen = () => onLive(true);
  source.onerror = () => onLive(false);
  return () => source.close();
}

export const store = {
  get<T>(key: string, fallback: T): T {
    try {
      const value = localStorage.getItem(key);
      return value === null ? fallback : JSON.parse(value);
    } catch {
      return fallback;
    }
  },
  set(key: string, value: unknown) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      return;
    }
  },
};

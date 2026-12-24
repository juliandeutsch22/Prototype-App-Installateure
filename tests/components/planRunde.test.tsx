import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { PLAN_NACHSEHEN_MS, usePlanRunde } from '@/features/assignments/planRunde';
import { aktualisierenAusloesen } from '@/lib/aktualisieren';

/*
  P-4 (Durchsicht 23.11.2026): der offene Plan sieht von selbst nach — alle
  fünf Minuten, solange er zu sehen ist, bei der Rückkehr in die App, bei
  „jetzt aktualisieren“ und auf Bitte der Seite. Im Hintergrund nie.
*/
let sichtbar: DocumentVisibilityState = 'visible';
const wechsel = (s: DocumentVisibilityState) => act(() => {
  sichtbar = s;
  document.dispatchEvent(new Event('visibilitychange'));
});
beforeEach(() => {
  vi.useFakeTimers();
  sichtbar = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => sichtbar);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('usePlanRunde', () => {
  it('wächst alle fünf Minuten — im Hintergrund nicht, bei der Rückkehr einmal', () => {
    const { result } = renderHook(() => usePlanRunde());
    expect(result.current.runde).toBe(0);
    act(() => { vi.advanceTimersByTime(PLAN_NACHSEHEN_MS - 1); });
    expect(result.current.runde).toBe(0);
    act(() => { vi.advanceTimersByTime(1); });
    expect(result.current.runde).toBe(1);
    wechsel('hidden');
    act(() => { vi.advanceTimersByTime(PLAN_NACHSEHEN_MS * 3); });
    expect(result.current.runde).toBe(1);
    wechsel('visible');
    expect(result.current.runde).toBe(2);
  });

  it('wächst bei „jetzt aktualisieren“ und auf Bitte; nach dem Schließen hört nichts mehr', () => {
    const { result, unmount } = renderHook(() => usePlanRunde());
    act(() => aktualisierenAusloesen());
    expect(result.current.runde).toBe(1);
    act(() => result.current.nachsehen());
    expect(result.current.runde).toBe(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

import { beforeEach, expect, it, vi } from 'vitest';
const push = vi.hoisted(() => vi.fn());
vi.mock('@/lib/live-alerts', () => ({ pushAlert: push }));
beforeEach(() => {
  vi.resetModules(); push.mockClear();
  const data = new Map<string, string>();
  vi.stubGlobal('window', {});
  vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => data.set(k,v) });
});
it('uses fresh model transitions without repeating identical results', async () => {
  const { applyServerBand } = await import('@/lib/sim-bridge');
  const row = { name: 'Ayesha', ward: 'ICU', phase: 'prediction', stress_level: 'moderate' as const, result_at: new Date().toISOString(), minutes_date: null, minutes_normal: 0, minutes_moderate: 0, minutes_high: 0 };
  applyServerBand([row]); applyServerBand([row]);
  expect(push).toHaveBeenCalledTimes(1);
  expect(push.mock.calls[0]?.[0].level).toBe('warning');
  applyServerBand([{ ...row, stress_level: 'high' }]);
  expect(push.mock.calls[1]?.[0].level).toBe('urgent');
  applyServerBand([{ ...row, stress_level: 'normal' }]);
  expect(push.mock.calls[2]?.[0].level).toBe('good');
});
it('ignores stale, invalid and calibrating results', async () => {
  const { applyServerBand } = await import('@/lib/sim-bridge');
  const row = { name: 'Ayesha', ward: 'ICU', phase: 'prediction', stress_level: 'high' as const, result_at: new Date(Date.now()-600000).toISOString(), minutes_date: null, minutes_normal: 0, minutes_moderate: 0, minutes_high: 0 };
  applyServerBand([row, {...row, result_at: 'invalid'}, {...row, phase: 'calibrating', result_at: new Date().toISOString()}]);
  expect(push).not.toHaveBeenCalled();
});

it('does not suppress server warnings when a local simulation cache is newer', async () => {
  localStorage.setItem('nursecare-sim-stress-v1', JSON.stringify({ Ayesha: {at: Date.now()+1000, level:'normal'} }));
  const { applyServerBand } = await import('@/lib/sim-bridge');
  applyServerBand([{ name:'Ayesha', ward:'ICU', phase:'prediction', stress_level:'moderate', result_at:new Date().toISOString(), minutes_date:null, minutes_normal:0, minutes_moderate:0, minutes_high:0 }]);
  expect(push).toHaveBeenCalledTimes(1);
});

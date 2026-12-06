import { describe, expect, it } from 'vitest';
import { AUTO_FADE, envelopeAt, envelopePoints, scheduleSegment } from '../../src/lib/audioEnvelope';

describe('fondus automatiques', () => {
  it('monte et descend autour du segment', () => {
    const env = envelopePoints(1, 3, 0.8);
    expect(envelopeAt(env, 1)).toBe(0);
    expect(envelopeAt(env, 2)).toBeCloseTo(0.8);
    expect(envelopeAt(env, 1 + AUTO_FADE / 2)).toBeCloseTo(0.4);
    expect(envelopeAt(env, 3)).toBe(0);
  });
  it('raccourcit le fondu sur un segment très court', () => {
    const env = envelopePoints(0, 0.01, 1);
    expect(env[1]?.t).toBeCloseTo(0.005);
    expect(envelopePoints(1, 1, 1)).toEqual([]);
  });
  it('planifie depuis le début', () => {
    const s = scheduleSegment({ start: 2, end: 4, sourceIn: 10, gain: 1, mediaId: 'm' }, 0);
    expect(s).toMatchObject({ delay: 2, offset: 10, duration: 2 });
    expect(s?.envelope[0]).toEqual({ t: 2, v: 0 });
  });
  it('planifie en cours de segment', () => {
    const s = scheduleSegment({ start: 2, end: 4, sourceIn: 10, gain: 0.5, mediaId: 'm' }, 3);
    expect(s).toMatchObject({ delay: 0, offset: 11, duration: 1 });
    expect(s?.envelope[0]).toEqual({ t: 0, v: 0.5 });
  });
  it('ignore un segment déjà passé', () => {
    expect(scheduleSegment({ start: 0, end: 1, sourceIn: 0, gain: 1, mediaId: 'm' }, 1)).toBeNull();
  });
});

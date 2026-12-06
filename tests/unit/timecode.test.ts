import { describe, expect, it } from 'vitest';
import { formatDuration, formatSrtTime, formatTimecode, parseTime, snapToFrame, timeToFrame } from '../../src/lib/timecode';

describe('timecode', () => {
  it('formate en MM:SS:II', () => {
    expect(formatTimecode(0)).toBe('00:00:00');
    expect(formatTimecode(1)).toBe('00:01:00');
    expect(formatTimecode(1.5)).toBe('00:01:15');
    expect(formatTimecode(61 + 29 / 30)).toBe('01:01:29');
    expect(formatTimecode(3600)).toBe('1:00:00:00');
  });
  it('résiste aux valeurs invalides', () => {
    expect(formatTimecode(-3)).toBe('00:00:00');
    expect(formatTimecode(Number.NaN)).toBe('00:00:00');
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0:00');
  });
  it('n’arrondit pas une image entière vers le bas', () => {
    expect(timeToFrame(0.1 * 3)).toBe(9);
    expect(formatTimecode(10 / 30)).toBe('00:00:10');
  });
  it('aimante sur l’image', () => {
    expect(snapToFrame(0.034)).toBeCloseTo(1 / 30);
    expect(snapToFrame(0.016)).toBe(0);
  });
  it('formate les durées', () => {
    expect(formatDuration(7.4)).toBe('0:07');
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(3723)).toBe('1:02:03');
  });
  it('formate le temps SRT', () => {
    expect(formatSrtTime(0)).toBe('00:00:00,000');
    expect(formatSrtTime(3661.2345)).toBe('01:01:01,235');
  });
  it('lit les saisies', () => {
    expect(parseTime('12')).toBe(12);
    expect(parseTime('1:05')).toBe(65);
    expect(parseTime('1:05,5')).toBe(65.5);
    expect(parseTime('00:01:15')).toBeCloseTo(1.5);
    expect(parseTime('1:75')).toBeNull();
    expect(parseTime('00:01:40')).toBeNull();
    expect(parseTime('abc')).toBeNull();
    expect(parseTime('')).toBeNull();
  });
});

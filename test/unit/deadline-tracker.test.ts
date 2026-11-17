import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DeadlineTracker } from '../../src/helpers/service/deadline-tracker';

describe('DeadlineTracker', () => {
  it('ticks at a twentieth of the timeout, from 5 ms to 1 s', () => {
    assert.equal(new DeadlineTracker(60_000).tickMs, 1000);
    assert.equal(new DeadlineTracker(2_000).tickMs, 100);
    assert.equal(new DeadlineTracker(60).tickMs, 5);
    assert.equal(new DeadlineTracker(1).tickMs, 5);
  });

  it('expires a deadline after the timeout, never earlier, and at most one tick later', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const tracker = new DeadlineTracker(1000);
    const expired: string[] = [];
    t.mock.timers.tick(30);
    tracker.add(() => expired.push('a'));
    t.mock.timers.tick(999);
    assert.deepEqual(expired, []);
    t.mock.timers.tick(tracker.tickMs + 1);
    assert.deepEqual(expired, ['a']);
  });

  it('expires each deadline once, in order, and not a removed one', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const tracker = new DeadlineTracker(100);
    const expired: string[] = [];
    tracker.add(() => expired.push('a'));
    const b = tracker.add(() => expired.push('b'));
    tracker.add(() => expired.push('c'));
    tracker.remove(b);
    tracker.remove(b);
    t.mock.timers.tick(1000);
    assert.deepEqual(expired, [
      'a',
      'c',
    ]);
  });

  it('restarts a touched deadline, and ignores a touch after it expired or was removed', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const tracker = new DeadlineTracker(100);
    const expired: string[] = [];
    const a = tracker.add(() => expired.push('a'));
    const b = tracker.add(() => expired.push('b'));
    for (let i = 0; i < 10; i++) {
      t.mock.timers.tick(50);
      tracker.touch(a);
    }
    assert.deepEqual(expired, ['b']);
    t.mock.timers.tick(200);
    assert.deepEqual(expired, [
      'b',
      'a',
    ]);
    tracker.touch(a);
    tracker.remove(b);
    tracker.touch(b);
    t.mock.timers.tick(1000);
    assert.deepEqual(expired, [
      'b',
      'a',
    ]);
  });

  it('keeps ticking after an expire callback throws, and stops its interval when nothing is pending', (t) => {
    t.mock.timers.enable({ apis: ['setInterval'] });
    const tracker = new DeadlineTracker(100);
    const expired: string[] = [];
    tracker.add(() => {
      throw new Error('boom');
    });
    tracker.add(() => expired.push('after'));
    t.mock.timers.tick(200);
    assert.deepEqual(expired, ['after']);
    assert.equal((tracker as any).interval, undefined);
    tracker.add(() => expired.push('again'));
    assert.notEqual((tracker as any).interval, undefined);
    t.mock.timers.tick(200);
    assert.deepEqual(expired, [
      'after',
      'again',
    ]);
  });

  it('starts an unreferenced interval, which never keeps the process alive', () => {
    const tracker = new DeadlineTracker(60_000);
    const deadline = tracker.add(() => undefined);
    const interval = (tracker as any).interval;
    assert.equal(interval.hasRef(), false);
    tracker.remove(deadline);
    clearInterval(interval);
  });
});

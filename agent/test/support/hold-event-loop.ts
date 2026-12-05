import { after } from "node:test";

/**
 * Keeps the event loop alive for the rest of this test file.
 *
 * Some code under test arms unref()'d timers on purpose (permission-card TTL, device-relay timeout, routine progress
 * check, AbortSignal.timeout): in the gateway a listening socket holds the loop open, so a pending timer must not keep the
 * process alive. In a test file nothing else is holding the loop, so a test that awaits a promise only such a timer can
 * settle is cancelled by node:test with "Promise resolution is still pending but the event loop has already resolved",
 * together with every later test in the file. Call this once at the top level of such a file.
 */
export function holdEventLoop(): void {
  const hold = setInterval(() => {}, 60_000);
  after(() => clearInterval(hold));
}

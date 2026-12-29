/**
 * Web Worker running one OptimizerSession per site group off the main UI thread so slider drags,
 * pan/zoom, and large 10,000+ point files stay 60fps responsive.
 */

import { GroupedSession } from './groups.js';

let session = null;

self.onmessage = (event) => {
  const msg = event.data;
  if (!msg) return;

  try {
    if (msg.type === 'setFeatures') {
      self.postMessage({
        type: 'progress',
        requestId: msg.requestId,
        stage: 'Indexing site geometry…',
      });
      session =
        msg.sets && msg.sets.length > 0
          ? new GroupedSession(msg.sets)
          : null;
      self.postMessage({ type: 'featuresReady', requestId: msg.requestId });
      return;
    }

    if (msg.type === 'keepClear') {
      session?.keepClear(msg.features);
      return;
    }

    if (msg.type === 'compute') {
      if (!session) {
        self.postMessage({
          type: 'error',
          requestId: msg.requestId,
          message: 'No features are selected to enclose.',
        });
        return;
      }
      const onProgress = (stage) => {
        self.postMessage({
          type: 'progress',
          requestId: msg.requestId,
          stage,
        });
      };
      // A large site gets a quick outline first, then the precise one. A convex
      // hull has only one form.
      const twice = session.large && Object.values(msg.own).some((o) => o.mode !== 'convex');
      for (const quick of twice ? [true, false] : [false]) {
        self.postMessage({
          type: 'result',
          requestId: msg.requestId,
          quick,
          result: session.compute({ onProgress, quick }, msg.own),
        });
      }
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};

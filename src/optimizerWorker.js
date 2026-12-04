/**
 * Web Worker running OptimizerSession off the main UI thread so slider drags,
 * pan/zoom, and large 10,000+ point files stay 60fps responsive.
 */

import { OptimizerSession } from './polygonOptimizer.js';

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
        msg.features && msg.features.length > 0
          ? new OptimizerSession(msg.features)
          : null;
      self.postMessage({ type: 'featuresReady', requestId: msg.requestId });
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
      const result = session.compute({
        mode: msg.mode,
        targetK: msg.targetK,
        bufferMeters: msg.bufferMeters,
        onProgress: (stage) => {
          self.postMessage({
            type: 'progress',
            requestId: msg.requestId,
            stage,
          });
        },
      });
      self.postMessage({
        type: 'result',
        requestId: msg.requestId,
        result,
      });
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      requestId: msg.requestId,
      message: err instanceof Error ? err.message : String(err),
    });
  }
};

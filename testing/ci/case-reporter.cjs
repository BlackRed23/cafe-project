'use strict';
// Sidecar evidence; does not load, patch, filter or execute test assertions.
// Synthesizes global test:summary on Node 20 (native on Node 22.4+/24).
module.exports = async function* (events) {
  const started = Date.now();
  let sawGlobalSummary = false;
  let suiteFailed = 0;
  const counts = {
    tests: 0,
    failed: 0,
    passed: 0,
    cancelled: 0,
    skipped: 0,
    todo: 0,
    topLevel: 0,
    suites: 0
  };

  for await (const event of events) {
    if (['test:pass', 'test:fail', 'test:summary'].includes(event.type)) {
      const data = event.data || {};
      if (event.type === 'test:summary') {
        if (!data.file) sawGlobalSummary = true;
      } else {
        if (data.nesting === 0) counts.topLevel += 1;
        if (data.details?.type === 'suite') {
          counts.suites += 1;
          if (event.type === 'test:fail') suiteFailed += 1;
        } else {
          counts.tests += 1;
          const isSkipped = data.skip !== undefined && data.skip !== false;
          const isTodo = data.todo !== undefined && data.todo !== false;
          const isCancelled = data.details?.error?.failureType === 'cancelledByParent';
          if (isSkipped) counts.skipped += 1;
          else if (isTodo) counts.todo += 1;
          else if (isCancelled) counts.cancelled += 1;
          else if (event.type === 'test:fail') counts.failed += 1;
          else counts.passed += 1;
        }
      }
      yield JSON.stringify({ type: event.type, ...data }) + '\n';
    }
  }

  if (!sawGlobalSummary) {
    const success = counts.failed === 0 && suiteFailed === 0 && counts.cancelled === 0;
    yield JSON.stringify({
      type: 'test:summary',
      success,
      counts,
      duration_ms: Date.now() - started
    }) + '\n';
  }
};

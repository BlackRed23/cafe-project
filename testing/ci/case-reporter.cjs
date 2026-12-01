'use strict';
// Sidecar evidence; does not load, patch, filter or execute test assertions.
module.exports = async function* (events) {
  for await (const event of events) {
    if (['test:pass','test:fail','test:summary'].includes(event.type)) {
      yield JSON.stringify({type:event.type,...event.data})+'\n';
    }
  }
};

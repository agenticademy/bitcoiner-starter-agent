// LangGraph keeps the config of a running step in Node's AsyncLocalStorage. A browser has none, so
// this keeps it only while a function runs, which is enough for interrupt() in src/agent/graph.js.
import { AsyncLocalStorageProviderSingleton } from '@langchain/core/singletons';

let store;
AsyncLocalStorageProviderSingleton.initializeGlobalInstance({
  getStore: () => store,
  run(value, work) { const before = store; store = value; try { return work(); } finally { store = before; } },
  enterWith(value) { store = value; },
});

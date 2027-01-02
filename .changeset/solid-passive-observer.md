---
'xstate': patch
'@xstate/solid': patch
---

Solid's `fromActorRef` and `useActor` now show an actor's error without changing how XState reports it. A parent can recover from a child failure without an extra global error.

```ts
// For a root actor with no error handler:
const snapshot = fromActorRef(actor);
actor.send({ type: 'FAIL' });
snapshot().status; // 'error'

// Before: the Solid subscription hid the unhandled error.
// After: XState reports the error once.
```

---
'xstate': patch
---

The new [Choose where data lives](https://github.com/statelyai/xstate/blob/next/docs/state-data.md) guide compares context, typestates, state input and invoked child machines. History restores the active state without its input. Keep values that must survive a return through history in context.

```ts
// Before, the message was lost when the state exited.
const before = { target: 'failed', input: { message: 'Offline' } };

// After, the message stays in context until a transition changes it.
const after = { target: 'failed', context: { message: 'Offline' } };
```

---
'xstate': patch
---

Starting a machine or entering a parallel state takes less time when the state has many regions. Each region still enters its initial state unless the transition targets a descendant.

```ts
const machine = createMachine({ type: 'parallel', states: regions });
const actor = createActor(machine).start();
```

---
'@xstate/codemod': patch
---

Migrate `assign` functions that copy the whole context to a patch with only the changed keys. The copied keys could undo context updates from parallel regions and exit actions.

```ts
// Before
assign(({ context }) => ({ ...context, count: context.count + 1 }));

// After
(args) => {
  return { context: { count: args.context.count + 1 } };
};
```

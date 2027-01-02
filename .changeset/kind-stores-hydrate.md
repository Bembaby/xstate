---
'@xstate/store': patch
---

`rehydrateStore()` now works when `validateSchemas()` is added after `persist()`. Previously it threw an unknown event error, and a store with async storage never hydrated or saved its changes.

```ts
const store = createStore({
  schemas: {
    context: z.object({ count: z.number() }),
    events: { inc: z.object({}) }
  },
  context: { count: 0 },
  on: { inc: (context) => ({ count: context.count + 1 }) }
})
  .with(persist({ name: 'counter', storage: AsyncStorage }))
  .with(validateSchemas());

// Before: StoreValidationError: Unknown event "__persist.rehydrate"
// After: The store validates the restored context and saves later changes.
await rehydrateStore(store);
```

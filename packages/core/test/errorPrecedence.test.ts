import { setTimeout as sleep } from 'node:timers/promises';
import {
  createActor,
  createAsyncLogic,
  createCallbackLogic,
  createMachine,
  createStepLogic
} from '../src/index.ts';
import { reportUnhandledError } from '../src/reportUnhandledError.ts';

vi.mock('../src/reportUnhandledError.ts', () => ({
  reportUnhandledError: vi.fn()
}));

const reported = vi.mocked(reportUnhandledError);

beforeEach(() => {
  reported.mockClear();
});

const boom = new Error('boom');

/**
 * Error-handling precedence contract. An error raised while an actor runs is
 * resolved by the first applicable step:
 *
 * 1. The nearest enclosing state's `onError` (the actor stays active).
 * 2. Subscribers with an `error` observer.
 * 3. `reportUnhandledError` (once) when any non-passive subscriber lacks an
 *    `error` observer, even if other subscribers received the error.
 */
describe('error precedence', () => {
  it('(a) an execution error recovered by state-level onError does not reach subscribers', async () => {
    const actor = createActor(
      createMachine({
        initial: 'active',
        states: {
          active: {
            on: {
              FAIL: () => {
                throw boom;
              }
            },
            onError: { target: 'recovered' }
          },
          recovered: {}
        }
      })
    );
    const error = vi.fn();
    actor.subscribe({ error });
    actor.start();
    actor.send({ type: 'FAIL' });
    await sleep(0);

    expect(actor.getSnapshot().status).toBe('active');
    expect(actor.getSnapshot().value).toBe('recovered');
    expect(error).not.toHaveBeenCalled();
    expect(reported).not.toHaveBeenCalled();
  });

  it('(b) the nearest enclosing ancestor onError wins', () => {
    const handledBy = vi.fn();
    const actor = createActor(
      createMachine({
        initial: 'outer',
        onError: () => {
          handledBy('root');
          return {};
        },
        states: {
          outer: {
            initial: 'middle',
            onError: () => {
              handledBy('outer');
              return {};
            },
            states: {
              middle: {
                initial: 'leaf',
                onError: () => {
                  handledBy('middle');
                  return {};
                },
                states: {
                  leaf: {
                    on: {
                      FAIL: () => {
                        throw boom;
                      }
                    }
                  }
                }
              }
            }
          }
        }
      })
    ).start();
    actor.send({ type: 'FAIL' });

    expect(actor.getSnapshot().status).toBe('active');
    expect(handledBy.mock.calls).toEqual([['middle']]);
  });

  it('(c) an unrecovered error goes to an error observer and is not reported globally', async () => {
    const actor = createActor(
      createMachine({
        on: {
          FAIL: () => {
            throw boom;
          }
        }
      })
    );
    const error = vi.fn();
    actor.subscribe({ error });
    actor.start();
    actor.send({ type: 'FAIL' });
    await sleep(10);

    expect(actor.getSnapshot().status).toBe('error');
    expect(error).toHaveBeenCalledExactlyOnceWith(boom);
    expect(reported).not.toHaveBeenCalled();
  });

  it('(d) an unrecovered error without an error observer is reported once', async () => {
    const actor = createActor(
      createMachine({
        on: {
          FAIL: () => {
            throw boom;
          }
        }
      })
    );
    actor.subscribe({ next: () => {} });
    actor.start();
    actor.send({ type: 'FAIL' });
    await sleep(10);

    expect(actor.getSnapshot().status).toBe('error');
    expect(reported).toHaveBeenCalledExactlyOnceWith(boom);
  });

  it('(e) a late error observer receives the error and suppresses a pending report', async () => {
    const actor = createActor(
      createMachine({
        on: {
          FAIL: () => {
            throw boom;
          }
        }
      })
    ).start();
    actor.send({ type: 'FAIL' });

    actor.subscribe({ next: () => {} });
    const error = vi.fn();
    actor.subscribe({ error });

    expect(error).toHaveBeenCalledExactlyOnceWith(boom);
    await sleep(0);
    expect(reported).not.toHaveBeenCalled();
  });

  it('(f) a throwing subscribe observer or on() listener does not kill the actor', () => {
    const actor = createActor(
      createMachine({
        initial: 'a',
        states: {
          a: {
            on: {
              NEXT: (_, enq) => {
                enq.emit({ type: 'moved' });
                return { target: 'b' };
              }
            }
          },
          b: {
            on: { NEXT: { target: 'a' } }
          }
        }
      })
    );
    const observerError = new Error('observer');
    const listenerError = new Error('listener');
    actor.subscribe(() => {
      throw observerError;
    });
    actor.on('moved', () => {
      throw listenerError;
    });
    actor.start();
    actor.send({ type: 'NEXT' });
    actor.send({ type: 'NEXT' });

    expect(actor.getSnapshot().status).toBe('active');
    expect(actor.getSnapshot().value).toBe('a');
    expect(reported).toHaveBeenCalledWith(observerError);
    expect(reported).toHaveBeenCalledWith(listenerError);
  });

  it('(g) a parent error stops all of its invoked and spawned children', () => {
    const child = createMachine({});
    const actor = createActor(
      createMachine({
        invoke: { id: 'invoked', src: child },
        entry: (_, enq) => {
          enq.spawn(child, { id: 'spawned' });
        },
        on: {
          FAIL: () => {
            throw boom;
          }
        }
      })
    );
    actor.subscribe({ error: () => {} });
    actor.start();
    const { invoked, spawned } = actor.getSnapshot().children as Record<
      string,
      any
    >;
    expect(invoked.getSnapshot().status).toBe('active');
    expect(spawned.getSnapshot().status).toBe('active');

    actor.send({ type: 'FAIL' });

    expect(actor.getSnapshot().status).toBe('error');
    expect(invoked.getSnapshot().status).toBe('stopped');
    expect(spawned.getSnapshot().status).toBe('stopped');
  });

  it("(h) an invoke failure in one parallel region is recovered by that region's onError without exiting siblings", () => {
    const siblingExit = vi.fn();
    const actor = createActor(
      createMachine({
        type: 'parallel',
        states: {
          left: {
            initial: 'working',
            states: {
              working: {
                invoke: {
                  src: createCallbackLogic(() => {
                    throw boom;
                  })
                }
              },
              failed: {}
            },
            onError: { target: '.failed' }
          },
          right: {
            initial: 'idle',
            states: {
              idle: { exit: siblingExit }
            }
          }
        }
      })
    ).start();

    expect(actor.getSnapshot().status).toBe('active');
    expect(actor.getSnapshot().value).toEqual({
      left: 'failed',
      right: 'idle'
    });
    expect(siblingExit).not.toHaveBeenCalled();
  });

  it('(i) an invoked child failure is delivered as xstate.error.actor for that child id', async () => {
    const received = vi.fn();
    const actor = createActor(
      createMachine({
        invoke: {
          id: 'fetcher',
          src: createAsyncLogic({
            run: async () => {
              throw boom;
            }
          })
        },
        on: {
          'xstate.error.actor': {
            matches: { actorId: 'fetcher' },
            to: ({ event }) => {
              received(event);
              return {};
            }
          }
        }
      })
    ).start();
    await sleep(0);

    expect(actor.getSnapshot().status).toBe('active');
    expect(received).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        type: 'xstate.error.actor',
        actorId: 'fetcher',
        error: boom
      })
    );
  });

  it('(j) mixed subscribers: error observer receives it and reportUnhandledError fires once', async () => {
    const actor = createActor(
      createMachine({
        on: {
          FAIL: () => {
            throw boom;
          }
        }
      })
    );
    const error = vi.fn();
    actor.subscribe({ error });
    actor.subscribe({ next: () => {} });
    actor.start();
    actor.send({ type: 'FAIL' });
    await sleep(10);

    expect(actor.getSnapshot().status).toBe('error');
    expect(error).toHaveBeenCalledExactlyOnceWith(boom);
    expect(reported).toHaveBeenCalledExactlyOnceWith(boom);

    actor.subscribe({ next: () => {} });
    actor.subscribe({ next: () => {}, passive: true });
    await sleep(0);

    expect(reported).toHaveBeenCalledExactlyOnceWith(boom);
  });

  const failing = createMachine({
    on: {
      FAIL: () => {
        throw boom;
      }
    }
  });

  it('reports an unhandled child failure once through its parent with a passive observer', async () => {
    const parent = createActor(
      createMachine({ invoke: { id: 'child', src: failing } })
    ).start();
    const child = parent.getSnapshot().children.child!;
    const error = vi.fn();
    child.subscribe({ passive: true, error });
    child.send({ type: 'FAIL' });
    await sleep(10);
    expect(parent.getSnapshot().status).toBe('error');
    expect(error).toHaveBeenCalledExactlyOnceWith(boom);
    expect(reported).toHaveBeenCalledExactlyOnceWith(boom);
  });

  it.each(['root', 'child'])(
    'keeps active subscriber behavior with a passive observer on a %s',
    async (kind) => {
      for (const handles of [true, false]) {
        const root =
          kind === 'root'
            ? createActor(failing).start()
            : createActor(
                createMachine({
                  initial: 'working',
                  states: {
                    working: {
                      invoke: {
                        id: 'child',
                        src: failing,
                        onError: { target: 'recovered' }
                      }
                    },
                    recovered: {}
                  }
                })
              ).start();
        const actor =
          kind === 'root' ? root : root.getSnapshot().children.child!;
        const active = vi.fn();
        const passive = vi.fn();
        actor.subscribe(handles ? { error: active } : { next: () => {} });
        actor.subscribe({ passive: true, error: passive });
        actor.send({ type: 'FAIL' });
        await sleep(10);
        expect(passive).toHaveBeenCalledExactlyOnceWith(boom);
        if (kind === 'child')
          expect(root.getSnapshot().value).toBe('recovered');
        if (handles) {
          expect(active).toHaveBeenCalledExactlyOnceWith(boom);
          expect(reported).not.toHaveBeenCalled();
        } else {
          expect(reported).toHaveBeenCalledExactlyOnceWith(boom);
        }
        root.stop();
      }
    }
  );

  it.each([
    { observed: false, loggingOnly: false },
    { observed: true, loggingOnly: false },
    { observed: false, loggingOnly: true },
    { observed: true, loggingOnly: true }
  ])(
    'delivers the failure to a step parent (logging only: $loggingOnly, passive observer: $observed)',
    async ({ observed, loggingOnly }) => {
      const log = vi.fn();
      const parent = createActor(
        createStepLogic({
          context: 0,
          run: ({ event }) => {
            if (event.type === 'xstate.error.actor') {
              log(event);
              if (!loggingOnly) return { context: 1 };
            }
          }
        })
      ).start();
      const child = parent.system.createActorRef(failing, { parent });
      child.start();

      const error = vi.fn();
      if (observed) child.subscribe({ passive: true, error });
      child.send({ type: 'FAIL' });
      await sleep(10);
      expect(log).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ error: boom })
      );
      expect(parent.getSnapshot().status).toBe('active');
      expect(parent.getSnapshot().context).toBe(loggingOnly ? 0 : 1);
      if (observed) expect(error).toHaveBeenCalledExactlyOnceWith(boom);
      expect(reported).not.toHaveBeenCalled();
      parent.stop();
    }
  );
});

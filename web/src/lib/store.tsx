import { createContext, useContext, useState, type PropsWithChildren } from 'react';
import { createStore, useStore, type StoreApi } from 'zustand';

// Expose a selector hook, never a module-level store or setState handle.
type UiField = string | boolean | number | null | ((...args: never[]) => void);
export function createUiStore<State extends Record<keyof State, UiField>>(
  initialize: (set: StoreApi<State>['setState']) => State,
) {
  const Context = createContext<StoreApi<State> | null>(null);
  function Provider({ children }: PropsWithChildren) {
    const [store] = useState(() => createStore(initialize));
    return <Context.Provider value={store}>{children}</Context.Provider>;
  }
  function useSelector<Value>(selector: (state: State) => Value) {
    const store = useContext(Context);
    if (!store) throw new Error('Missing store Provider');
    return useStore(store, selector);
  }
  return { Provider, useSelector };
}

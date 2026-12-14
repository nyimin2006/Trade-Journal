import { lazy, type ComponentProps, type ComponentType } from 'react';

export function createRetryableLazy<
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  TComponent extends ComponentType<any>,
>(loader: () => Promise<{ default: TComponent }>) {
  let LazyInner = lazy(loader);

  function RetryableLazyComponent(props: ComponentProps<TComponent>) {
    return <LazyInner {...props} />;
  }

  return {
    Component: RetryableLazyComponent,
    reset: () => {
      LazyInner = lazy(loader);
    },
  };
}

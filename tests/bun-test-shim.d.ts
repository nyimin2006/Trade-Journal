// Minimal type surface for `bun:test` so `tsc -b` can type-check the test suite
// without pulling in @types/bun. Runtime behavior is provided by Bun itself.
declare module 'bun:test' {
  type AnyFn = (...args: never[]) => unknown;
  type FnArgs<TFn> = TFn extends (...args: infer A) => unknown ? A : never[];
  type FnReturn<TFn> = TFn extends (...args: never[]) => infer R ? R : unknown;

  type AsyncCompatible<R> = R extends PromiseLike<infer U>
    ? R | PromiseLike<U>
    : R;

  export interface MockHandle<TFn extends AnyFn = (...args: unknown[]) => unknown> {
    mockImplementation(
      fn: (...args: FnArgs<TFn>) => AsyncCompatible<FnReturn<TFn>>,
    ): MockHandle<TFn>;
    mockResolvedValue(value: Awaited<FnReturn<TFn>>): MockHandle<TFn>;
    mockReturnValue(value: AsyncCompatible<FnReturn<TFn>>): MockHandle<TFn>;
    mockRestore(): void;
    mock: { calls: FnArgs<TFn>[] };
  }

  export interface Matchers {
    not: Matchers;
    resolves: Matchers;
    rejects: Matchers;
    toBe(expected: unknown): void;
    toEqual(expected: unknown): void;
    toStrictEqual(expected: unknown): void;
    toContain(expected: unknown): void;
    toHaveLength(expected: number): void;
    toBeNull(): void;
    toBeUndefined(): void;
    toBeDefined(): void;
    toBeTruthy(): void;
    toBeFalsy(): void;
    toBeGreaterThan(expected: number): void;
    toBeGreaterThanOrEqual(expected: number): void;
    toBeLessThan(expected: number): void;
    toBeLessThanOrEqual(expected: number): void;
    toBeCloseTo(expected: number, digits?: number): void;
    toMatch(expected: string | RegExp): void;
    toStartWith(expected: string): void;
    toEndWith(expected: string): void;
    toThrow(expected?: unknown): void;
    toHaveBeenCalled(): void;
    toHaveBeenCalledTimes(expected: number): void;
    toHaveBeenCalledWith(...args: unknown[]): void;
    toMatchObject(expected: unknown): void;
    toHaveProperty(key: string, value?: unknown): void;
  }

  export function describe(name: string, fn: () => void): void;
  export function test(
    name: string,
    fn: () => void | Promise<void>,
    timeout?: number,
  ): void;
  export function expect(actual: unknown): Matchers;
  export function spyOn<
    T extends object,
    K extends keyof T,
  >(
    obj: T,
    key: K,
  ): T[K] extends AnyFn ? MockHandle<T[K]> : MockHandle;
}

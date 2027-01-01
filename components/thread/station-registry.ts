import type { StationFactory, StationKind } from '@/lib/thread/types';

/**
 * Station factories live in the lazily loaded runtime (they pull in GSAP and the shape
 * library). ThreadRoot installs them before it publishes the engine; useThreadStation only
 * calls a factory once the engine exists, so a factory is always installed by then.
 */
let installed: Readonly<Record<StationKind, StationFactory>> | null = null;
const proxies = new Map<StationKind, StationFactory>();

export function installStationFactories(factories: Readonly<Record<StationKind, StationFactory>>): void {
  installed = factories;
}

/** A stable factory for `kind` that forwards to the installed one. */
export function stationFactory(kind: StationKind): StationFactory {
  let proxy = proxies.get(kind);
  if (!proxy) {
    proxy = (el, ctx) => {
      const factory = installed?.[kind];
      if (!factory) throw new Error(`station "${kind}" requested before the thread runtime loaded`);
      return factory(el, ctx);
    };
    proxies.set(kind, proxy);
  }
  return proxy;
}

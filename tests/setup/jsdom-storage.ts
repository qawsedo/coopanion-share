// Vitest preserves Node's storage globals; browser tests use their jsdom window's storage.
declare const jsdom: { window: { localStorage: unknown; sessionStorage: unknown; Element: { prototype: object }; MouseEvent: new (...args: any[]) => any } } | undefined;
if (typeof jsdom !== 'undefined') {
  for (const key of ['localStorage', 'sessionStorage'] as const) {
    Object.defineProperty(globalThis, key, { value: jsdom.window[key], configurable: true, writable: true });
  }
  // jsdom has no Web Animations: an element there runs no animation
  const element = jsdom.window.Element.prototype;
  if (!('getAnimations' in element)) Object.defineProperty(element, 'getAnimations', { value: () => [], configurable: true, writable: true });
  if (!('PointerEvent' in jsdom.window)) {
    class PointerEvent extends jsdom.window.MouseEvent {}
    Object.defineProperty(jsdom.window, 'PointerEvent', { value: PointerEvent, configurable: true });
    Object.defineProperty(globalThis, 'PointerEvent', { value: PointerEvent, configurable: true, writable: true });
  }
  const css = (jsdom.window as unknown as { CSS?: { escape?: (value: string) => string } }).CSS;
  if (!css) Object.defineProperty(jsdom.window, 'CSS', { value: {}, configurable: true });
  const cssObject = (jsdom.window as unknown as { CSS: { escape?: (value: string) => string } }).CSS;
  if (!cssObject.escape) cssObject.escape = value => String(value).replace(/[^A-Za-z0-9_-]/gu, character => `\\${character}`);
  Object.defineProperty(globalThis, 'CSS', { value: cssObject, configurable: true, writable: true });
}

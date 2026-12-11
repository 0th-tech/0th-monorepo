// Node has no page: these fakes stand in for the browser globals the SDK uses
function storage(): Storage {
  const items = new Map<string, string>();
  return {
    get length() {
      return items.size;
    },
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
    clear: () => items.clear(),
    key: (index) => [...items.keys()][index] ?? null,
  };
}

export const page = {
  url: new URL("http://localhost:5173/"),
  /** Where the page last sent the browser */
  assigned: "",
};

Object.assign(globalThis, {
  localStorage: storage(),
  sessionStorage: storage(),
  location: {
    get hash() {
      return page.url.hash;
    },
    get pathname() {
      return page.url.pathname;
    },
    get search() {
      return page.url.search;
    },
    assign: (url: string) => void (page.assigned = url),
  },
  history: {
    replaceState: (_: unknown, __: string, url: string) =>
      void (page.url = new URL(url, page.url)),
  },
});

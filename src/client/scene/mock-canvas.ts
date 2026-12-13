export function withMockCanvas(fn: (drawCalls: string[]) => void): void {
  const drawCalls: string[] = [];
  const prevDoc = (globalThis as { document?: unknown }).document;
  const stubCtx = new Proxy(
    {},
    {
      get(_, prop) {
        if (prop === "createLinearGradient" || prop === "createRadialGradient") {
          return () => ({ addColorStop() {} });
        }
        if (prop === "measureText") return () => ({ width: 50 });
        if (prop === "fillText") return (text: string) => drawCalls.push(text);
        return () => {};
      },
      set() {
        return true;
      },
    },
  );
  (globalThis as { document?: unknown }).document = {
    createElement: () => ({ width: 0, height: 0, getContext: () => stubCtx }),
  };
  try {
    fn(drawCalls);
  } finally {
    if (prevDoc === undefined) delete (globalThis as { document?: unknown }).document;
    else (globalThis as { document?: unknown }).document = prevDoc;
  }
}

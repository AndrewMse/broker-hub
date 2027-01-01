/** One id per confirmed order: the same order keeps it for every retry, a changed one gets a new id. */
export function createIds(make: () => string) {
  let kept: { print: string; id: string } | null = null;
  return {
    for(print: string) {
      if (kept?.print !== print) kept = { print, id: make() };
      return kept.id;
    },
    keep(print: string, id: string) {
      kept = { print, id };
    },
    /** After the engine has an answer under this id: the next order is another order */
    forget() {
      kept = null;
    },
  };
}

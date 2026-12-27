/** Files from another assistant that were dropped into the chat: kept in this window until the Bring screen takes them. */
let waiting: { readonly ws: string; readonly files: readonly File[] } | undefined;

/** A download of Claude or ChatGPT, or a skill: not something to be attached to a question. */
export const isArrival = (name: string): boolean => /\.(?:zip|skill)$/i.test(name);
export function handOver(ws: string, files: readonly File[]): void {
  waiting = { ws, files };
}
export function takeOver(ws: string): readonly File[] | undefined {
  const w = waiting;
  waiting = undefined;
  return w !== undefined && w.ws === ws ? w.files : undefined;
}

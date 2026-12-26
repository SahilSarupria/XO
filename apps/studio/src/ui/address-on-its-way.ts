/**
 * ADR 0130 — the address that was pasted into the chat, on its way to Apps. It is held in this window only and never stored: an address
 * can hold a key.
 */
let held: string | undefined;
export const bringAddress = (address: string | undefined): void => {
  held = address;
};
export const broughtAddress = (): string => held ?? '';

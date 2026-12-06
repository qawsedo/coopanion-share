export const SCREEN_WATCH_MODEL_TEXT = {
  batch: (startedAt: string, endedAt: string) => `Screen observation from ${startedAt} to ${endedAt}.`,
  unavailable: (id: string, name: string, reason: string) => `Display ${id} (${name}) was unavailable: ${reason}.`,
  contactSheet: (id: string, name: string, width: number, height: number) => `Screen contact sheet for display ${id} (${name}), ${width}×${height}.`,
  captured: (id: string, name: string, width: number, height: number) => `Display ${id} (${name}), ${width}×${height}, has one contact sheet of selected frames.`,
  partialFailure: (id: string, name: string, reason: string) => `Some samples from display ${id} (${name}) failed: ${reason}.`,
  imageUnreadable: (id: string, name: string, reason: string) => `Display ${id} (${name}) image could not be read: ${reason}.`,
} as const;

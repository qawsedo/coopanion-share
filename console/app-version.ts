/** The app's version and channel, set by scripts/stage.ts when it builds the settings window. */
declare const COOPANION_VERSION: string;
declare const COOPANION_CHANNEL: 'github' | 'steam' | 'share';

export const APP_VERSION: string = COOPANION_VERSION;
export const APP_CHANNEL: 'github' | 'steam' | 'share' = COOPANION_CHANNEL;

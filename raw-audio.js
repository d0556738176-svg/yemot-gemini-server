// 31.12 (owner, extension 13): extension 13 = extension 2 without the tuning for pleasant phone listening
// (level, clarity, noise, ceiling). The call keeps its "raw" flag (AsyncLocalStorage), so everything the call
// starts - cache lookup, download, conversion - uses plain audio and its own folder; extension 2 is untouched.
import { AsyncLocalStorage } from 'node:async_hooks';

const als = new AsyncLocalStorage();
export function enterRaw() { als.enterWith({ ...(als.getStore() || {}), raw: true }); }
export const rawOn = () => als.getStore()?.raw === true;
// Folder of the saved phone audio of a video: extension 13 has its own, so a tuned copy of extension 2 is never played there (and the other way).
export const audioRoot = () => (rawOn() ? '/2/youtuberaw/' : '/2/youtubeaudio/');

/**
 * Preload of the settings window: the page reads its language from localStorage
 * (`cortico.console.language`) when it loads (console/base/language.ts); here that is the app
 * language, written before each page load.
 *
 * window.coopanionWindow supplies the platform, sends the page palette to the native window controls and,
 * in a packaged app, reads and sets the start at login.
 *
 * In a build that updates itself (app/updater.cjs), the page also gets `window.coopanionUpdate`: the
 * updater's last step and its later ones, which the version line shows (console/features/release.ts).
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('coopanionWindow', {
  platform: process.platform,
  setTheme: (theme) => ipcRenderer.send('settings:theme', theme),
  ...ipcRenderer.sendSync('settings:login-item') === null ? {} : {
    loginItem: {
      get: () => ipcRenderer.sendSync('settings:login-item'),
      set: (on) => ipcRenderer.send('settings:login-item', on === true),
    },
  },
});

try {
  localStorage.setItem('cortico.console.language', ipcRenderer.sendSync('settings:language'));
} catch { /* a page without storage (the starting page) */ }

if (ipcRenderer.sendSync('settings:update').auto) {
  contextBridge.exposeInMainWorld('coopanionUpdate', {
    step: () => ipcRenderer.sendSync('settings:update').step,
    onStep: (listener) => {
      const handler = (_e, step) => listener(step);
      ipcRenderer.on('settings:update', handler);
      return () => ipcRenderer.removeListener('settings:update', handler);
    },
  });
}

contextBridge.exposeInMainWorld('coopanionSync', {
  status: () => ipcRenderer.invoke('settings:sync:status'),
  prepare: input => ipcRenderer.invoke('settings:sync:prepare', input),
  execute: input => ipcRenderer.invoke('settings:sync:execute', input),
  cancelPlan: input => ipcRenderer.invoke('settings:sync:cancel-plan', input),
  listBatchItems: input => ipcRenderer.invoke('settings:sync:batch-items', input),
  retryBatchItems: input => ipcRenderer.invoke('settings:sync:retry-batch-items', input),
  extensionData: () => ipcRenderer.invoke('settings:sync:extension-data'),
  approveExtensionData: (scope) => ipcRenderer.invoke('settings:sync:extension-data:approve', scope),
  chooseExtensionDirectory: name => ipcRenderer.invoke('settings:sync:extension-data:choose-directory', name),
  listHistory: (filters) => ipcRenderer.invoke('settings:sync:history', filters),
  previewHistory: (reference, options) => ipcRenderer.invoke('settings:sync:history-preview', reference, options),
  downloadHistory: (reference) => ipcRenderer.invoke('settings:sync:history-download', reference),
  connect: (connection) => ipcRenderer.invoke('settings:sync:connect', connection),
  retryConnection: () => ipcRenderer.invoke('settings:sync:retry'),
  cancelPendingConnection: () => ipcRenderer.invoke('settings:sync:cancel-pending'),
  syncNow: () => ipcRenderer.invoke('settings:sync:sync-now'),
  checkRemote: () => ipcRenderer.invoke('settings:sync:check-remote'),
  publish: () => ipcRenderer.invoke('settings:sync:publish'),
  restore: () => ipcRenderer.invoke('settings:sync:restore'),
  disconnect: () => ipcRenderer.invoke('settings:sync:disconnect'),
  publishExtension: (name) => ipcRenderer.invoke('settings:sync:publish-extension', name),
});

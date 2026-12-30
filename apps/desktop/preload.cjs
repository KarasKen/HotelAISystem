const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("hotelDesktop", {
  serverUrl: ipcRenderer.sendSync("hotel:server-url"),
  appVersion: ipcRenderer.sendSync("hotel:app-version"),
  saveServerUrl: (url) => ipcRenderer.invoke("hotel:save-server-url", url),
  openServerSettings: () => ipcRenderer.invoke("hotel:open-server-settings"),
  openApp: () => ipcRenderer.invoke("hotel:open-app"),
  installUpdate: (pkg) => ipcRenderer.invoke("hotel:install-update", pkg),
  applyBrandIcon: (icon) => ipcRenderer.invoke("hotel:apply-brand-icon", icon),
});

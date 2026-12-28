const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("hotelDesktop", {
  serverUrl: ipcRenderer.sendSync("hotel:server-url"),
  saveServerUrl: (url) => ipcRenderer.invoke("hotel:save-server-url", url),
  openServerSettings: () => ipcRenderer.invoke("hotel:open-server-settings"),
  openApp: () => ipcRenderer.invoke("hotel:open-app"),
  installUpdate: (pkg) => ipcRenderer.invoke("hotel:install-update", pkg),
});

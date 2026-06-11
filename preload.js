const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("electronAPI", {
  startScan: () => ipcRenderer.send("start-scan"),
  onScanUpdate: (callback) =>
    ipcRenderer.on("scan-update", (event, data) => callback(data)),
  onScanFinished: (callback) =>
    ipcRenderer.on("scan-finished", (event, data) => callback(data)),
});

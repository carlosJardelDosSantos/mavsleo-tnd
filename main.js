const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const { runScan, limited } = require('./diagnostic/engine');

let mainWindow;
let scanning = false;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1150,
    height: 850,
    icon: path.join(__dirname, 'favicon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.loadFile('tnd.html');
  mainWindow.setMenu(null);
}

app.whenReady().then(createWindow);

ipcMain.on('start-scan', async (event) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame || scanning) return;
  scanning = true;
  const sender = event.sender;
  let active = true;
  const send = (channel, data) => { if (!sender.isDestroyed()) sender.send(channel, data); };
  try {
    const result = await limited(runScan(update => { if (active) send('scan-update', update); }), 55000, 'Tempo máximo da varredura excedido');
    send('scan-finished', result);
  } catch (error) {
    send('scan-finished', { error: error.message });
  } finally {
    active = false;
    scanning = false;
  }
});

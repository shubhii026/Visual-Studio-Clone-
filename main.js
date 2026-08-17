const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const fs = require('fs');
const path = require('path');
const pty = require('node-pty');

let ptyProcess;

function createWindow() {
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false
    }
  });
  win.loadFile('index.html');

  const shell = process.platform === 'win32' ? 'powershell.exe' : 'bash';
  ptyProcess = pty.spawn(shell, [], {
    name: 'xterm-color',
    cols: 80,
    rows: 24,
    cwd: process.env.HOME || process.env.USERPROFILE,
    env: process.env
  });

  ptyProcess.onData((data) => {
    win.webContents.send('terminal-output', data);
  });

  ipcMain.on('terminal-input', (event, input) => {
    ptyProcess.write(input);
  });

  ipcMain.on('terminal-resize', (event, cols, rows) => {
    ptyProcess.resize(cols, rows);
  });
}

app.whenReady().then(createWindow);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('open-folder', async () => {
  const result = await dialog.showOpenDialog({
    properties: ['openDirectory']
  });
  if (result.canceled) return null;
  const folderPath = result.filePaths[0];
  return { folderPath, files: readFolder(folderPath) };
});

ipcMain.handle('read-folder', async (event, folderPath) => {
  return readFolder(folderPath);
});

ipcMain.handle('read-file', async (event, filePath) => {
  return fs.readFileSync(filePath, 'utf-8');
});

ipcMain.handle('save-file', async (event, filePath, content) => {
  fs.writeFileSync(filePath, content, 'utf-8');
  return true;
});

// NAYA: naya file banane ka handler
ipcMain.handle('create-file', async (event, folderPath, fileName) => {
  const newFilePath = path.join(folderPath, fileName);
  if (fs.existsSync(newFilePath)) {
    return { success: false, error: 'File already exists' };
  }
  fs.writeFileSync(newFilePath, '', 'utf-8');
  return { success: true, filePath: newFilePath };
});

// NAYA: naya folder banane ka handler
ipcMain.handle('create-folder', async (event, parentPath, folderName) => {
  const newFolderPath = path.join(parentPath, folderName);
  if (fs.existsSync(newFolderPath)) {
    return { success: false, error: 'Folder already exists' };
  }
  fs.mkdirSync(newFolderPath);
  return { success: true, folderPath: newFolderPath };
});

function readFolder(dirPath) {
  const items = fs.readdirSync(dirPath, { withFileTypes: true });
  return items.map(item => ({
    name: item.name,
    path: path.join(dirPath, item.name),
    isDirectory: item.isDirectory()
  }));
}
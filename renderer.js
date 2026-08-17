const path = require('path');
const { ipcRenderer } = require('electron');
const { Terminal } = require('xterm');
const { FitAddon } = require('xterm-addon-fit');

window.monacoPath = path.join(__dirname, 'node_modules/monaco-editor/min/vs');
const loaderPath = path.join(window.monacoPath, 'loader.js');
const script = document.createElement('script');
script.src = loaderPath;

let editorInstance;
let openFiles = [];
let activeFilePath = null;
let currentRootFolder = null;

const tabBarEl = document.getElementById('tab-bar');

script.onload = () => {
  require.config({ paths: { vs: window.monacoPath } });
  require(['vs/editor/editor.main'], () => {
    editorInstance = monaco.editor.create(document.getElementById('editor'), {
      value: '',
      theme: 'vs-dark',
      automaticLayout: true
    });

    editorInstance.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      saveCurrentFile();
    });
  });
};
document.head.appendChild(script);

document.getElementById('openFolderBtn').addEventListener('click', async () => {
  await handleOpenFolder();
});

async function handleOpenFolder() {
  const result = await ipcRenderer.invoke('open-folder');
  if (!result) return;
  currentRootFolder = result.folderPath;
  refreshFileList();
}

async function refreshFileList() {
  if (!currentRootFolder) return;
  const files = await ipcRenderer.invoke('read-folder', currentRootFolder);
  const listEl = document.getElementById('fileList');
  listEl.innerHTML = '';
  renderFileList(files, listEl, 0);
}

function renderFileList(files, containerEl, depth) {
  files.forEach(file => {
    const div = document.createElement('div');
    div.className = 'file-item';
    div.style.paddingLeft = (depth * 16 + 6) + 'px';
    div.textContent = (file.isDirectory ? '📁 ' : '📄 ') + file.name;
    containerEl.appendChild(div);

    if (file.isDirectory) {
      const childContainer = document.createElement('div');
      childContainer.style.display = 'none';
      containerEl.appendChild(childContainer);
      let loaded = false;
      let expanded = false;

      div.addEventListener('click', async () => {
        expanded = !expanded;
        if (expanded) {
          div.textContent = '📂 ' + file.name;
          childContainer.style.display = 'block';
          if (!loaded) {
            const subFiles = await ipcRenderer.invoke('read-folder', file.path);
            renderFileList(subFiles, childContainer, depth + 1);
            loaded = true;
          }
        } else {
          div.textContent = '📁 ' + file.name;
          childContainer.style.display = 'none';
        }
      });
    } else {
      div.addEventListener('click', () => openFile(file.path, file.name));
    }
  });
}

async function openFile(filePath, fileName) {
  const existing = openFiles.find(f => f.path === filePath);
  if (existing) {
    setActiveFile(filePath);
    return;
  }

  const content = await ipcRenderer.invoke('read-file', filePath);
  const language = guessLanguage(fileName);
  const model = monaco.editor.createModel(content, language);

  model.onDidChangeContent(() => {
    const fileObj = openFiles.find(f => f.path === filePath);
    if (fileObj) {
      fileObj.dirty = true;
      renderTabs();
    }
  });

  openFiles.push({ path: filePath, name: fileName, model, dirty: false });
  setActiveFile(filePath);
}

function setActiveFile(filePath) {
  activeFilePath = filePath;
  const fileObj = openFiles.find(f => f.path === filePath);
  if (fileObj && editorInstance) {
    editorInstance.setModel(fileObj.model);
    document.getElementById('status-file').textContent = fileObj.name;
  }
  renderTabs();
}

function closeFile(filePath) {
  const index = openFiles.findIndex(f => f.path === filePath);
  if (index === -1) return;
  openFiles[index].model.dispose();
  openFiles.splice(index, 1);

  if (activeFilePath === filePath) {
    if (openFiles.length > 0) {
      setActiveFile(openFiles[openFiles.length - 1].path);
    } else {
      activeFilePath = null;
      editorInstance.setModel(monaco.editor.createModel('', 'plaintext'));
    }
  }
  renderTabs();
}

function renderTabs() {
  tabBarEl.innerHTML = '';
  openFiles.forEach(file => {
    const tab = document.createElement('div');
    tab.className = 'tab' + (file.path === activeFilePath ? ' active' : '');

    const nameSpan = document.createElement('span');
    nameSpan.textContent = file.name;
    tab.appendChild(nameSpan);

    const dotSpan = document.createElement('span');
    dotSpan.className = 'dot';
    dotSpan.textContent = '●';
    dotSpan.style.display = file.dirty ? 'inline' : 'none';
    tab.appendChild(dotSpan);

    const closeBtn = document.createElement('span');
    closeBtn.className = 'close-btn';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeFile(file.path);
    });
    tab.appendChild(closeBtn);

    tab.addEventListener('click', () => setActiveFile(file.path));
    tabBarEl.appendChild(tab);
  });
}

async function saveCurrentFile() {
  if (!activeFilePath) return;
  const fileObj = openFiles.find(f => f.path === activeFilePath);
  if (!fileObj) return;
  const content = fileObj.model.getValue();
  await ipcRenderer.invoke('save-file', activeFilePath, content);
  fileObj.dirty = false;
  renderTabs();
}

function closeActiveTab() {
  if (activeFilePath) closeFile(activeFilePath);
}

// ---- NAYA: Custom input modal (prompt() ki jagah) ----
const inputModalOverlay = document.getElementById('input-modal-overlay');
const inputModalInput = document.getElementById('input-modal-input');
const inputModalLabel = document.getElementById('input-modal-label');
let inputModalCallback = null;

function showInputModal(labelText, callback) {
  inputModalLabel.textContent = labelText;
  inputModalInput.value = '';
  inputModalOverlay.style.display = 'flex';
  inputModalInput.focus();
  inputModalCallback = callback;
}

function closeInputModal() {
  inputModalOverlay.style.display = 'none';
  inputModalCallback = null;
}

inputModalInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const value = inputModalInput.value.trim();
    const cb = inputModalCallback;
    closeInputModal();
    if (value && cb) cb(value);
  } else if (e.key === 'Escape') {
    closeInputModal();
  }
});

inputModalOverlay.addEventListener('click', (e) => {
  if (e.target === inputModalOverlay) closeInputModal();
});

// ---- New File / New Folder (ab custom modal use karte hain) ----
function createNewFile() {
  if (!currentRootFolder) {
    showInputModal('Pehle koi folder open karo! (Esc dabao)', () => {});
    return;
  }
  showInputModal('Naye file ka naam likho (jaise test.js):', async (fileName) => {
    const result = await ipcRenderer.invoke('create-file', currentRootFolder, fileName);
    if (!result.success) {
      console.log('Error: ' + result.error);
      return;
    }
    await refreshFileList();
    openFile(result.filePath, fileName);
  });
}

function createNewFolder() {
  if (!currentRootFolder) {
    showInputModal('Pehle koi folder open karo! (Esc dabao)', () => {});
    return;
  }
  showInputModal('Naye folder ka naam likho:', async (folderName) => {
    const result = await ipcRenderer.invoke('create-folder', currentRootFolder, folderName);
    if (!result.success) {
      console.log('Error: ' + result.error);
      return;
    }
    await refreshFileList();
  });
}

document.getElementById('newFileBtn').addEventListener('click', createNewFile);
document.getElementById('newFolderBtn').addEventListener('click', createNewFolder);

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key === 's') {
    e.preventDefault();
    saveCurrentFile();
  }
});

function guessLanguage(fileName) {
  const ext = fileName.split('.').pop();
  const map = {
    js: 'javascript', ts: 'typescript', py: 'python', html: 'html',
    css: 'css', json: 'json', md: 'markdown', java: 'java', c: 'c', cpp: 'cpp'
  };
  return map[ext] || 'plaintext';
}

// ---- Terminal setup ----
const term = new Terminal({
  theme: { background: '#1e1e1e' },
  fontSize: 13,
  cursorBlink: true
});
const fitAddon = new FitAddon();
term.loadAddon(fitAddon);
term.open(document.getElementById('terminal-container'));
fitAddon.fit();

term.onData((data) => {
  ipcRenderer.send('terminal-input', data);
});

ipcRenderer.on('terminal-output', (event, data) => {
  term.write(data);
});

window.addEventListener('resize', () => {
  fitAddon.fit();
});

// ---- Command Palette ----
const paletteOverlay = document.getElementById('palette-overlay');
const paletteInput = document.getElementById('palette-input');
const paletteResults = document.getElementById('palette-results');

const commands = [
  { label: 'File: Save', action: () => saveCurrentFile() },
  { label: 'File: Open Folder', action: () => handleOpenFolder() },
  { label: 'File: New File', action: () => createNewFile() },
  { label: 'File: New Folder', action: () => createNewFolder() },
  { label: 'File: Close Active Tab', action: () => closeActiveTab() },
  { label: 'View: Toggle Terminal Focus', action: () => term.focus() }
];

let selectedIndex = 0;

function openPalette() {
  paletteOverlay.style.display = 'flex';
  paletteInput.value = '';
  paletteInput.focus();
  selectedIndex = 0;
  renderPaletteResults(commands);
}

function closePalette() {
  paletteOverlay.style.display = 'none';
}

function renderPaletteResults(list) {
  paletteResults.innerHTML = '';
  list.forEach((cmd, i) => {
    const div = document.createElement('div');
    div.className = 'palette-item' + (i === selectedIndex ? ' selected' : '');
    div.textContent = cmd.label;
    div.addEventListener('click', () => {
      cmd.action();
      closePalette();
    });
    paletteResults.appendChild(div);
  });
}

paletteInput.addEventListener('input', () => {
  const query = paletteInput.value.toLowerCase();
  const filtered = commands.filter(c => c.label.toLowerCase().includes(query));
  selectedIndex = 0;
  renderPaletteResults(filtered);
});

paletteInput.addEventListener('keydown', (e) => {
  const query = paletteInput.value.toLowerCase();
  const filtered = commands.filter(c => c.label.toLowerCase().includes(query));

  if (e.key === 'ArrowDown') {
    e.preventDefault();
    selectedIndex = Math.min(selectedIndex + 1, filtered.length - 1);
    renderPaletteResults(filtered);
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    selectedIndex = Math.max(selectedIndex - 1, 0);
    renderPaletteResults(filtered);
  } else if (e.key === 'Enter') {
    e.preventDefault();
    if (filtered[selectedIndex]) {
      filtered[selectedIndex].action();
      closePalette();
    }
  } else if (e.key === 'Escape') {
    closePalette();
  }
});

paletteOverlay.addEventListener('click', (e) => {
  if (e.target === paletteOverlay) closePalette();
});

window.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'p') {
    e.preventDefault();
    openPalette();
  }
});
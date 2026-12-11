const { contextBridge, ipcRenderer: ipc } = require('electron');
const on = (ch) => (cb) => ipc.on(ch, (_e, ...a) => cb(...a));

contextBridge.exposeInMainWorld('api', {
  projects: () => ipc.invoke('projects'),
  tokens: () => ipc.invoke('tokens'),
  quota: () => ipc.invoke('quota'),
  settings: () => ipc.invoke('settings'),
  build: () => ipc.invoke('build'),
  setTheme: (t, bar) => ipc.invoke('settings:theme', t, bar),
  setSize: (s) => ipc.invoke('settings:size', s),
  addProject: () => ipc.invoke('project:add'),
  scan: () => ipc.invoke('project:scan'),
  removeProject: (p) => ipc.invoke('project:remove', p),
  addRoot: () => ipc.invoke('roots:add'),
  removeRoot: (r) => ipc.invoke('roots:remove', r),
  create: (o) => ipc.invoke('pty:create', o),
  write: (id, d) => ipc.send('pty:write', id, d),
  resize: (id, c, r) => ipc.send('pty:resize', id, c, r),
  kill: (id) => ipc.send('pty:kill', id),
  clipRead: () => ipc.invoke('clip:read'),
  clipWrite: (t) => ipc.send('clip:write', t),
  openUrl: (u) => ipc.send('open-url', u),
  onData: on('pty:data'),
  onExit: on('pty:exit'),
  onQuota: on('quota'),
});

const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Consent
  getConsentStatus: () => ipcRenderer.invoke('get-consent-status'),
  giveConsent: () => ipcRenderer.invoke('give-consent'),
  
  // Authentication
  login: (credentials) => ipcRenderer.invoke('login', credentials),
  logout: () => ipcRenderer.invoke('logout'),
  
  // Attendance
  startDay: (payload) => ipcRenderer.invoke('start-day', payload),
  endDay: () => ipcRenderer.invoke('end-day'),
  
  // App state
  getAppState: () => ipcRenderer.invoke('get-app-state'),
  getTrackingStats: () => ipcRenderer.invoke('get-tracking-stats'),
  getDailySummary: () => ipcRenderer.invoke('get-daily-summary'),
  submitProgress: (payload) => ipcRenderer.invoke('submit-progress', payload),

  // TRINETRA: task attribution + capture telemetry
  getTasks: () => ipcRenderer.invoke('get-tasks'),
  setActiveTask: (taskId) => ipcRenderer.invoke('set-active-task', taskId),
  getScreenshotStatus: () => ipcRenderer.invoke('get-screenshot-status'),
  captureNow: () => ipcRenderer.invoke('capture-now'),

  // Auto-update: version policy status + verified installer download/run
  getUpdateStatus: () => ipcRenderer.invoke('get-update-status'),
  runAgentUpdate: () => ipcRenderer.invoke('run-agent-update'),

  // Event listeners
  onShowConsent: (callback) => ipcRenderer.on('show-consent', callback),
  onShowLogin: (callback) => ipcRenderer.on('show-login', callback),
  onShowDashboard: (callback) => ipcRenderer.on('show-dashboard', callback),
  onDayStatusChanged: (callback) => ipcRenderer.on('day-status-changed', (event, data) => callback(data)),
  onTasksUpdated: (callback) => ipcRenderer.on('tasks-updated', (event, data) => callback(data)),
  onScreenshotStatus: (callback) => ipcRenderer.on('screenshot-status', (event, data) => callback(data)),
  onUpdateStatus: (callback) => ipcRenderer.on('agent-update-status', (event, data) => callback(data))
});

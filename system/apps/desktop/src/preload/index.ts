import { contextBridge } from 'electron';
contextBridge.exposeInMainWorld('fm1box', { version: '0.1.0' });

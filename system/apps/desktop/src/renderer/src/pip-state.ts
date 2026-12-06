/** Shared compact-window state, independent of firmware and project state. */
import {create} from 'zustand';
import {registerCommand,registerRendererService,callTool} from '@fm1box/editor/ui';
export const usePip=create<{enabled:boolean}>(()=>({enabled:false}));
/** Connect main-owned window changes and the View menu command to the existing renderer. */
export function registerPipUi(){registerRendererService('app.pip',payload=>{usePip.setState({enabled:!!(payload as {enabled:boolean}).enabled});return {ok:true};});registerCommand({id:'app.pip',title:'Mini player / PiP',group:'View',run:()=>{void callTool('app.pip',{enabled:!usePip.getState().enabled});}});}

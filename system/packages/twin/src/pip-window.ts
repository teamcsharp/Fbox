import {useEffect,useRef,type PointerEvent as ReactPointerEvent} from 'react';
import {callTool} from '@fm1box/editor/ui';

export type PipEdge='move'|'n'|'s'|'e'|'w'|'ne'|'nw'|'se'|'sw';
interface Gesture {id:number;edge:PipEdge;x:number;y:number;sentX:number;sentY:number;dragged:boolean;busy:boolean;cancelled:boolean}

/** Move the PiP from its pixels and resize its edges without stealing ordinary clicks, notes or context menus.
 * Screen coordinates remain stable as the window moves. Serialized updates coalesce pointer traffic;
 * a four-pixel threshold distinguishes a click from a move. Unmount/blur cancels unsent deltas.
 */
export function usePipWindowDrag(report:(message:string)=>void){
  const gesture=useRef<Gesture|null>(null);
  /** Flush the latest pointer delta, keeping at most one native geometry request in flight. */
  const pump=async(g:Gesture)=>{if(g.busy||g.cancelled)return;if(!g.dragged&&g.edge==='move'&&Math.hypot(g.x-g.sentX,g.y-g.sentY)<4)return;g.dragged=true;g.busy=true;
    try{while(!g.cancelled&&(g.x!==g.sentX||g.y!==g.sentY)){const x=g.x,y=g.y;await callTool('app.pip.geometry',{edge:g.edge,dx:x-g.sentX,dy:y-g.sentY});g.sentX=x;g.sentY=y;}}
    catch(error){g.cancelled=true;report(String(error));}finally{g.busy=false;}
  };
  /** Cancel unsent movements after focus loss or leaving PiP; never reset firmware. */
  const cancel=()=>{if(gesture.current)gesture.current.cancelled=true;gesture.current=null;};
  useEffect(()=>{window.addEventListener('blur',cancel);return()=>{window.removeEventListener('blur',cancel);cancel();};},[]);
  /** Capture left-button drags; the device stage retains keyboard focus and right-click remains available. */
  const begin=(event:ReactPointerEvent<HTMLElement>,edge:PipEdge)=>{if(event.button!==0)return;cancel();gesture.current={id:event.pointerId,edge,x:event.screenX,y:event.screenY,sentX:event.screenX,sentY:event.screenY,dragged:false,busy:false,cancelled:false};event.currentTarget.setPointerCapture(event.pointerId);};
  /** Feed screen-space pointer positions to the serialized native updater. */
  const move=(event:ReactPointerEvent<HTMLElement>)=>{const g=gesture.current;if(!g||g.id!==event.pointerId)return;g.x=event.screenX;g.y=event.screenY;void pump(g);};
  /** Preserve the final pointer position, then release capture for normal controls and keyboard use. */
  const end=(event:ReactPointerEvent<HTMLElement>)=>{const g=gesture.current;if(!g||g.id!==event.pointerId)return;move(event);gesture.current=null;if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);};
  return {begin,move,end,cancel};
}

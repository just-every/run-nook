import {useCallback,useSyncExternalStore} from 'react'

function subscribe(update:()=>void){
 window.addEventListener('nook:previews',update)
 window.addEventListener('storage',update)
 return()=>{window.removeEventListener('nook:previews',update);window.removeEventListener('storage',update)}
}

const serverSnapshot=()=>false

export function useInlinePreviews(user:string,conversation:string){
 const snapshot=useCallback(()=>{
  try{return localStorage.getItem(`nook:previews:${window.location.origin}:${user}:${conversation}`)!=='hidden'}
  catch{return true}
 },[user,conversation])
 return useSyncExternalStore(subscribe,snapshot,serverSnapshot)
}

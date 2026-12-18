import { useSyncExternalStore } from 'react'
const mobile = window.matchMedia('(max-width: 767px)')
function subscribe(onChange: () => void) {
  mobile.addEventListener('change', onChange)
  return () => mobile.removeEventListener('change', onChange)
}
export function useIsMobile() {
  return useSyncExternalStore(subscribe, () => mobile.matches)
}

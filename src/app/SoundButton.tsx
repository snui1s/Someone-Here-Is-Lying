import { useSyncExternalStore } from 'react'
import { isSoundOn, onSoundChange, setSoundOn } from './sound.ts'

/** Turns all sound on or off. The choice is kept for the next visit. */
export function SoundButton() {
  const isOn = useSyncExternalStore(onSoundChange, isSoundOn)
  return (
    <button className="button sound" type="button" aria-label={isOn ? 'ปิดเสียง' : 'เปิดเสียง'} onClick={() => setSoundOn(!isOn)}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <path className="body" d="M4 9.5v5h3.5L12.5 19V5L7.5 9.5Z" />
        <path d={isOn ? 'M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11' : 'm16 9.5 5 5m0-5-5 5'} />
      </svg>
    </button>
  )
}

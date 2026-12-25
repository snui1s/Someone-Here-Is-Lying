import { useLayoutEffect, useRef, type ReactNode } from 'react'

interface Props {
  title: string
  /** Goes before the title. */
  picture?: ReactNode
  /** Goes under the title. */
  subtitle?: ReactNode
  children: ReactNode
  onClose: () => void
}

export function Dialog({ title, picture, subtitle, children, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  // A layout effect closes the dialog while it is still in the page, which lets the browser return focus to the opener.
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (!dialog.open) dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      // The body below fills the dialog, so a click on the dialog itself landed outside it.
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-body">
        <header>
          {picture}
          <div>
            <h2 id="dialog-title">{title}</h2>
            {subtitle}
          </div>
        </header>
        {children}
      </div>
    </dialog>
  )
}

import type React from 'react'
import './shiny-button.css'

type ShinyButtonProps = Omit<
  React.ComponentPropsWithRef<'button'>,
  'className' | 'type'
> & {
  className?: string
  size?: 'default' | 'sm' | 'icon'
  variant?: 'primary' | 'secondary' | 'danger' | 'warning'
}

export function ShinyButton({
  children,
  className = '',
  size = 'default',
  variant = 'primary',
  ...props
}: ShinyButtonProps) {
  return (
    <button
      type="button"
      className={`shiny-cta shiny-cta--${variant} shiny-cta--${size} ${className}`.trim()}
      {...props}
    >
      <span>{children}</span>
    </button>
  )
}

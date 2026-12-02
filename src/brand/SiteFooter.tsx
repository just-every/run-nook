import { NookMark } from './NookMark'
import { sourceUrl } from './links'

export function SiteFooter({variant = 'instance', name}: {variant?: 'instance' | 'site'; name?: string}) {
  return (
    <footer className="site-footer">
      <div className="site-footer-brand">
        <a className="footer-brand" href="/" aria-label={name ? `${name} home` : 'Nook home'}>
          <NookMark className="site-brand-mark" />
          <span className="site-brand-word" data-rer-name={name ? true : undefined} aria-hidden="true">{name ?? 'nook'}</span>
        </a>
        <p>Room for your team.</p>
      </div>
      <nav className="site-footer-nav" aria-label="Footer">
        <a href="/docs">Docs</a>
        <a href={sourceUrl}>Source</a>
        {variant === 'instance' && <a href="/signin">Sign in</a>}
        <span className="footer-licence">MIT licensed</span>
      </nav>
    </footer>
  )
}
